// tests/quota-atomic.test.js
// 验证 chargeQuota 在并发下不超卖：
//   - 事务路径：mock 并发 50 调用，最终 count <= limit (20)
//   - 事务失败 → 返回 quota_busy 且写 error_log，不降级到 inc+rollback
const assert = require('assert');
const Module = require('module');
const path = require('path');

const ai = path.join(__dirname, '..', 'cloudfunctions', 'aiAnalyzeWrong', 'index.js');

// ---- Mock wx-server-sdk ----
function makeCloudStub(dbStub) {
  return {
    DYNAMIC_CURRENT_ENV: 'test',
    init() {},
    getWXContext() { return { OPENID: 'oTEST' }; },
    database() { return dbStub; },
    openapi: undefined,
    downloadFile() { return Promise.resolve({ fileContent: Buffer.from('x') }); },
  };
}

function patchRequire(stubMap) {
  const original = Module.prototype.require;
  Module.prototype.require = function (id) {
    if (Object.prototype.hasOwnProperty.call(stubMap, id)) {
      return stubMap[id];
    }
    return original.apply(this, arguments);
  };
  return () => { Module.prototype.require = original; };
}

// ---- 场景 1：事务路径 + 并发 50 → count 应 <= 20 ----
function scenarioTxConcurrent() {
  let storedCount = 0;
  let serial = Promise.resolve();
  const _cmd = {
    inc: (n) => ({ __op: 'inc', n }),
    lt: (n) => ({ __op: 'lt', n }),
  };
  const dbStub = {
    command: _cmd,
    serverDate() { return new Date(); },
    collection(name) {
      return {
        doc(_id) {
          return {
            get: () => Promise.resolve({ data: name === 'users' ? null : null }),
            update() { return Promise.resolve({ stats: { updated: 0 } }); },
            set() { return Promise.resolve({}); },
            where() { return { update: () => Promise.resolve({ stats: { updated: 0 } }) }; }
          };
        },
        where() {
          return {
            limit: () => ({ get: () => Promise.resolve({ data: [] }) }),
            update: () => Promise.resolve({ stats: { updated: 0 } }),
          };
        },
        add() { return Promise.resolve({ _id: 'x' }); },
      };
    },
    // 事务串行化（模拟 db 锁），保证并发不超卖
    runTransaction(fn) {
      const job = serial.then(async () => {
        const transaction = {
          collection(_coll) {
            return {
              doc(_id) {
                return {
                  get: () => Promise.resolve(storedCount > 0 ? { data: { count: storedCount } } : null),
                  update: () => { storedCount += 1; return Promise.resolve({}); },
                  set: () => { storedCount = 1; return Promise.resolve({}); },
                };
              },
            };
          },
        };
        return await fn(transaction);
      });
      serial = job.catch(() => {});
      return job;
    },
  };

  const cloudStub = makeCloudStub(dbStub);
  const restore = patchRequire({
    'wx-server-sdk': cloudStub,
    'node-fetch': () => Promise.reject(new Error('no net')),
  });
  delete require.cache[require.resolve(ai)];
  // 我们只需要 chargeQuota 内部行为；直接 require 模块然后取出函数：模块没 export chargeQuota，
  // 改成"通过反射"——读源码字符串拼装一个 thunk 太脆。换思路：
  // 用 require + 强行调 main 不实际，因为还要校 path-guard。所以直接读源码后用 eval 把 chargeQuota
  // 抽出来跑。
  const fs = require('fs');
  const src = fs.readFileSync(ai, 'utf8');
  const m = src.match(/async function chargeQuota\(openid\)[\s\S]*?\r?\n\}\r?\n/);
  assert.ok(m, '抽不出 chargeQuota 源码');
  const fn = new Function('db', 'cloud', `${m[0]}\nreturn chargeQuota;`)(dbStub, cloudStub);

  restore();

  return Promise.all(Array.from({ length: 50 }, () => fn('oTEST'))).then(results => {
    let okCount = 0, overCount = 0;
    for (const r of results) {
      if (r.ok) okCount++;
      else if (/已用完|额度/.test(r.msg || '')) overCount++;
    }
    assert.ok(storedCount <= 20, `count 必须 <= 20, 实际 ${storedCount}`);
    assert.ok(okCount === 20, `成功扣减必须正好 20, 实际 ${okCount}`);
    assert.ok(overCount === 30, `超额拒绝必须 30, 实际 ${overCount}`);
  });
}

// ---- 场景 2：事务抛错 → quota_busy + error_log 落 ----
async function scenarioTxFail() {
  const logged = [];
  const dbStub = {
    command: { inc: () => ({}), lt: () => ({}) },
    serverDate() { return new Date(); },
    collection(name) {
      return {
        doc() {
          return {
            get: () => Promise.resolve(null),
            update: () => Promise.resolve({ stats: { updated: 0 } }),
            set: () => Promise.resolve({}),
            where() { return { update: () => Promise.resolve({ stats: { updated: 0 } }) }; }
          };
        },
        where() {
          return {
            limit: () => ({ get: () => Promise.resolve({ data: [] }) }),
            update: () => Promise.resolve({ stats: { updated: 0 } }),
          };
        },
        add(payload) { if (name === 'error_log') logged.push(payload); return Promise.resolve({}); },
      };
    },
    runTransaction() { return Promise.reject(new Error('集合不存在')); },
  };

  const fs = require('fs');
  const src = fs.readFileSync(ai, 'utf8');
  const m = src.match(/async function chargeQuota\(openid\)[\s\S]*?\r?\n\}\r?\n/);
  const fn = new Function('db', `${m[0]}\nreturn chargeQuota;`)(dbStub);

  const r = await fn('oTEST');
  assert.strictEqual(r.ok, false, '事务失败时必须返回 ok:false');
  assert.strictEqual(r.msg, 'quota_busy', '事务失败时 msg=quota_busy');
  assert.ok(logged.length >= 1, '必须写 error_log');
  assert.strictEqual(logged[0].data.type, 'quota_tx_failed');
}

// ---- 场景 3：无事务 fallback 下，已达上限不能 set 覆盖为 1 ----
async function scenarioFallbackOverLimitDoesNotReset() {
  let quotaDoc = { _id: 'oTEST_2099-01-01', _openid: 'oTEST', date: '2099-01-01', count: 20 };
  const dbStub = {
    command: {
      inc: (n) => ({ __op: 'inc', n }),
      lt: (n) => ({ __op: 'lt', n })
    },
    serverDate() { return new Date('2099-01-01T00:00:00Z'); },
    collection(name) {
      return {
        doc() {
          return {
            get: () => Promise.resolve({ data: name === 'ai_quota' ? quotaDoc : null }),
            where(cond) {
              return {
                update: ({ data }) => {
                  if (name !== 'ai_quota') return Promise.resolve({ stats: { updated: 0 } });
                  const lt = cond.count && cond.count.__op === 'lt' ? cond.count.n : undefined;
                  if (typeof lt === 'number' && !(quotaDoc.count < lt)) {
                    return Promise.resolve({ stats: { updated: 0 } });
                  }
                  if (data.count && data.count.__op === 'inc') quotaDoc.count += data.count.n;
                  return Promise.resolve({ stats: { updated: 1 } });
                }
              };
            },
            set: ({ data }) => {
              quotaDoc = { _id: quotaDoc._id, ...data };
              return Promise.resolve({});
            }
          };
        },
        where() {
          return {
            limit: () => ({ get: () => Promise.resolve({ data: [] }) })
          };
        },
        add() { return Promise.resolve({}); }
      };
    }
  };

  const fs = require('fs');
  const src = fs.readFileSync(ai, 'utf8');
  const m = src.match(/async function chargeQuota\(openid\)[\s\S]*?\r?\n\}\r?\n/);
  const fn = new Function('db', `${m[0]}\nreturn chargeQuota;`)(dbStub);

  const realDate = Date;
  global.Date = class extends realDate {
    constructor(...args) {
      if (args.length) return new realDate(...args);
      return new realDate('2099-01-01T00:00:00Z');
    }
    static now() { return new realDate('2099-01-01T00:00:00Z').getTime(); }
    static parse(v) { return realDate.parse(v); }
    static UTC(...args) { return realDate.UTC(...args); }
  };
  try {
    const r = await fn('oTEST');
    assert.strictEqual(r.ok, false, 'over-limit fallback path must reject');
    assert.strictEqual(quotaDoc.count, 20, 'over-limit fallback path must not reset count to 1');
  } finally {
    global.Date = realDate;
  }
}

(async () => {
  await scenarioTxConcurrent();
  await scenarioTxFail();
  await scenarioFallbackOverLimitDoesNotReset();
  console.log('quota-atomic ok');
})().catch(e => { console.error(e); process.exit(1); });
