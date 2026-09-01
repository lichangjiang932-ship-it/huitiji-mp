// tests/quota-atomic.test.js
// 真行为测试：直接执行 cloudfunctions/common/lib/quota.js（全仓唯一的原子扣减实现），
// 而不是从 aiAnalyzeWrong 源码里正则抠函数再 eval —— 后者随实现搬家就断，且测的是字符串不是行为。
// 覆盖：
//   1. 事务路径并发 50 次 → 最多扣满 limit(20)，不超卖
//   2. 事务抛错 → { ok:false, code:'quota_busy' } 且落 error_log(quota_tx_failed)，不降级 inc+rollback
//   3. 无事务降级路径下，已达上限不得被 doc.set 覆盖回 count=1
//   4. aiAnalyzeWrong 传入的 docId/dateKey 覆盖生效（保证存量 AI 配额数据不需要迁移）
const assert = require('assert');
const path = require('path');

const { chargeDailyQuota } = require(path.join(
  __dirname, '..', 'cloudfunctions', 'common', 'lib', 'quota.js'
));

const CMD = {
  inc: (n) => ({ __op: 'inc', n }),
  lt: (n) => ({ __op: 'lt', n })
};

// ---- 场景 1：事务路径 + 并发 50 → 正好 20 成功 ----
async function scenarioTxConcurrent() {
  let storedCount = 0;
  let serial = Promise.resolve();
  const db = {
    command: CMD,
    serverDate: () => new Date(),
    collection: () => ({ add: () => Promise.resolve({}) }),
    // 事务串行化（模拟 db 锁），保证并发下不超卖
    runTransaction(fn) {
      const job = serial.then(() => fn({
        collection: () => ({
          doc: () => ({
            get: () => Promise.resolve(storedCount > 0 ? { data: { count: storedCount } } : null),
            update: () => { storedCount += 1; return Promise.resolve({}); },
            set: () => { storedCount = 1; return Promise.resolve({}); }
          })
        })
      }));
      serial = job.catch(() => {});
      return job;
    }
  };

  const results = await Promise.all(Array.from({ length: 50 },
    () => chargeDailyQuota(db, { openid: 'oTEST', key: 'ai', limit: 20 })));

  const okCount = results.filter(r => r.ok).length;
  const overCount = results.filter(r => !r.ok && r.code === 'quota_exhausted').length;
  assert.strictEqual(storedCount, 20, `count 必须正好 20, 实际 ${storedCount}`);
  assert.strictEqual(okCount, 20, `成功扣减必须正好 20, 实际 ${okCount}`);
  assert.strictEqual(overCount, 30, `超额拒绝必须 30, 实际 ${overCount}`);
  assert.ok(/已用完|额度/.test(results.find(r => !r.ok).msg || ''), '超额需给用户可读文案');
}

// ---- 场景 2：事务抛错 → quota_busy + error_log ----
async function scenarioTxFail() {
  const logged = [];
  const db = {
    command: CMD,
    serverDate: () => new Date(),
    collection: (name) => ({
      add: (payload) => { if (name === 'error_log') logged.push(payload); return Promise.resolve({}); }
    }),
    runTransaction: () => Promise.reject(new Error('集合不存在'))
  };

  const r = await chargeDailyQuota(db, { openid: 'oTEST', key: 'ai', limit: 20 });
  assert.strictEqual(r.ok, false, '事务失败时必须返回 ok:false');
  assert.strictEqual(r.code, 'quota_busy', '事务失败时 code=quota_busy');
  assert.strictEqual(r.msg, 'quota_busy', '事务失败时 msg=quota_busy');
  assert.ok(logged.length >= 1, '必须写 error_log');
  assert.strictEqual(logged[0].data.type, 'quota_tx_failed');
  assert.ok(logged[0].data.exp > Date.now(), 'error_log 必须带 TTL(exp) 供清理任务回收');
}

// ---- 场景 3：无事务 fallback，已达上限不得被 set 覆盖成 1 ----
async function scenarioFallbackOverLimitDoesNotReset() {
  let quotaDoc = { _id: 'k', _openid: 'oTEST', date: 'ai_2099-01-01', count: 20 };
  const db = {
    command: CMD,
    serverDate: () => new Date('2099-01-01T00:00:00Z'),
    collection: (name) => ({
      add: () => Promise.resolve({}),
      doc: () => ({
        get: () => Promise.resolve(name === 'ai_quota' ? { data: quotaDoc } : null),
        where: (cond) => ({
          update: ({ data }) => {
            const lt = cond.count && cond.count.__op === 'lt' ? cond.count.n : undefined;
            if (typeof lt === 'number' && !(quotaDoc.count < lt)) {
              return Promise.resolve({ stats: { updated: 0 } });
            }
            if (data.count && data.count.__op === 'inc') quotaDoc.count += data.count.n;
            return Promise.resolve({ stats: { updated: 1 } });
          }
        }),
        set: ({ data }) => { quotaDoc = { _id: quotaDoc._id, ...data }; return Promise.resolve({}); }
      })
    })
    // 故意不提供 runTransaction，强制走降级分支
  };

  const r = await chargeDailyQuota(db, { openid: 'oTEST', key: 'ai', limit: 20 });
  assert.strictEqual(r.ok, false, 'over-limit fallback path must reject');
  assert.strictEqual(r.code, 'quota_exhausted', 'over-limit 需返回 quota_exhausted');
  assert.strictEqual(quotaDoc.count, 20, 'over-limit fallback path must not reset count to 1');
}

// ---- 场景 4：docId / dateKey / overLimitMsg 覆盖生效（AI 桶兼容存量数据）----
async function scenarioKeyOverrides() {
  const written = {};
  const db = {
    command: CMD,
    serverDate: () => new Date(),
    collection: (name) => ({
      add: () => Promise.resolve({}),
      doc: (id) => {
        written.collection = name;
        written.docId = id;
        return {
          get: () => Promise.resolve(null),
          where: () => ({ update: () => Promise.resolve({ stats: { updated: 0 } }) }),
          set: ({ data }) => { written.data = data; return Promise.resolve({}); }
        };
      }
    })
  };

  const r = await chargeDailyQuota(db, {
    openid: 'oTEST', key: 'ai', limit: 20, collection: 'ai_quota',
    docId: 'oTEST_2099-01-01', dateKey: '2099-01-01', overLimitMsg: '今日 AI 讲题额度已用完'
  });
  assert.strictEqual(r.ok, true, '首次扣减应成功');
  assert.strictEqual(written.collection, 'ai_quota');
  assert.strictEqual(written.docId, 'oTEST_2099-01-01', 'docId 覆盖必须生效（存量 AI 配额 key 不迁移）');
  assert.strictEqual(written.data.date, '2099-01-01', 'dateKey 覆盖必须生效');
  assert.strictEqual(written.data.count, 1);

  // 不传覆盖时走默认命名空间（各配额桶 date 不相撞，避开 (_openid,date) 唯一索引）
  const today = new Date().toISOString().slice(0, 10);
  await chargeDailyQuota(db, { openid: 'oTEST', key: 'erase', limit: 5 });
  assert.strictEqual(written.docId, `oTEST_erase_${today}`, '默认 docId 应含 key 命名空间');
  assert.strictEqual(written.data.date, `erase_${today}`, '默认 date 应含 key 命名空间');
}

(async () => {
  await scenarioTxConcurrent();
  await scenarioTxFail();
  await scenarioFallbackOverLimitDoesNotReset();
  await scenarioKeyOverrides();
  console.log('quota-atomic ok');
})().catch(e => { console.error(e); process.exit(1); });
