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
// 业务日取北京时间（cnDayKey）：用 UTC 日期拼期望值会在北京时间 0-8 点窗口必挂（时区地雷）
const { cnDayKey } = require(path.join(
  __dirname, '..', 'cloudfunctions', 'common', 'lib', 'day-key.js'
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
// 2026-09：改用符合真实 SDK 语义的 fake collection —— 原先的 mock 把条件 update 挂在
// `doc()` 上（照着一个其实不存在的链式形态搭的），实现改用 collection.where 后必然挂。
// 注意 fixture 的 _id 必须与实现算出的 key 一致（`${openid}_${key}_${today}`，
// today 取北京时间业务日）—— 用 'k' 这类假 id 会让条件更新命中 0 行、误走 set 分支，
// 测出来的是"错路径也通过"。
async function scenarioFallbackOverLimitDoesNotReset() {
  const { fakeCollection, fakeCommand } = require('./helpers/fake-collection');
  const { cnDayKey } = require(path.join(__dirname, '..', 'cloudfunctions', 'common', 'lib', 'day-key.js'));
  const today = cnDayKey();
  const key = 'oTEST_ai_' + today;
  const store = { [key]: { _id: key, _openid: 'oTEST', date: 'ai_' + today, count: 20 } };
  const db = {
    command: fakeCommand,
    serverDate: () => new Date(),
    collection: (name) => fakeCollection(name, name === 'ai_quota' ? store : {})
    // 故意不提供 runTransaction，强制走降级分支
  };

  const r = await chargeDailyQuota(db, { openid: 'oTEST', key: 'ai', limit: 20 });
  assert.strictEqual(r.ok, false, 'over-limit fallback path must reject');
  assert.strictEqual(r.code, 'quota_exhausted', 'over-limit 需返回 quota_exhausted');
  assert.strictEqual(store[key].count, 20, 'over-limit fallback path must not reset count to 1');
}

// ---- 场景 4：docId / dateKey / overLimitMsg 覆盖生效（AI 桶兼容存量数据）----
async function scenarioKeyOverrides() {
  const { fakeCollection, fakeCommand } = require('./helpers/fake-collection');
  const written = {};
  const db = {
    command: fakeCommand,
    serverDate: () => new Date(),
    collection: (name) => fakeCollection(name, {}, {
      onSet: ({ id, data }) => { written.collection = name; written.docId = id; written.data = data; }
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
  const today = cnDayKey();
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
