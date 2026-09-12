// tests/ai-quota-refund-idempotent.test.js
// 行为测试：AI 讲题额度的幂等退款 + 卡死 job 清扫。
// 两个问题：
//   1. refundQuota 原来只做 count -1，没有幂等键 —— 同一 job 的失败路径被重试/多个分支
//      各退一次，用户额度越退越多（白嫖）。现在按 jobId 写 quota_refunds 占位 doc 去重。
//   2. job 卡在 status:'solving'（进程挂了/超时）时 quotaState 永远停在 'charged'，
//      额度被永久扣着没人退。现在由 cleanupExpiredExports 定时清扫超时 job 并退款。
const assert = require('assert');
const Module = require('module');
const path = require('path');

const AI = path.join(__dirname, '..', 'cloudfunctions', 'aiAnalyzeWrong', 'index.js');
const CLEANUP = path.join(__dirname, '..', 'cloudfunctions', 'cleanupExpiredExports', 'index.js');

function patchRequire(stubMap) {
  const original = Module.prototype.require;
  Module.prototype.require = function (id) {
    if (Object.prototype.hasOwnProperty.call(stubMap, id)) return stubMap[id];
    return original.apply(this, arguments);
  };
  return () => { Module.prototype.require = original; };
}

// 共享的内存 db：quota_refunds 按 _id 去重（模拟真实唯一键），ai_quota 记 count
function makeDb(state) {
  const _ = {
    inc: (n) => ({ __op: 'inc', n }),
    gt: (n) => ({ __op: 'gt', n }),
    lt: (v) => ({ __op: 'lt', v }),
    eq: (v) => ({ __op: 'eq', v }),
    in: (arr) => ({ __op: 'in', arr })
  };
  return {
    command: _,
    serverDate: () => new Date(),
    collection(name) {
      return {
        add: ({ data }) => {
          if (name === 'quota_refunds') {
            // 2026-09：可注入「非冲突型失败」（DB 抖动），验证退款不得被静默跳过
            if (state.failRefundIds && state.failRefundIds.has(data._id)) {
              return Promise.reject(new Error('network timeout'));
            }
            if (state.refunds[data._id]) return Promise.reject(new Error('duplicate key _id'));
            state.refunds[data._id] = data;
            return Promise.resolve({ _id: data._id });
          }
          if (name === 'error_log') state.errorLogs.push(data);
          return Promise.resolve({ _id: 'x' });
        },
        doc: (id) => ({
          get: () => Promise.resolve({ data: state.quota[id] || null }),
          where: (w) => ({
            update: ({ data }) => {
              const q = state.quota[id];
              if (!q) return Promise.resolve({ stats: { updated: 0 } });
              if (w.count && w.count.__op === 'gt' && !(q.count > w.count.n)) {
                return Promise.resolve({ stats: { updated: 0 } });
              }
              if (data.count && data.count.__op === 'inc') q.count += data.count.n;
              return Promise.resolve({ stats: { updated: 1 } });
            }
          }),
          update: ({ data }) => {
            if (name === 'ai_quota' && state.quota[id] && data.count && data.count.__op === 'inc') {
              state.quota[id].count += data.count.n;
            }
            return Promise.resolve({ stats: { updated: 1 } });
          },
          set: () => Promise.resolve({}),
          remove: () => Promise.resolve({})
        }),
        where: (w) => ({
          field: () => ({ limit: () => ({ get: () => Promise.resolve({ data: query(state, name, w) }) }) }),
          limit: () => ({ get: () => Promise.resolve({ data: query(state, name, w) }) }),
          orderBy: () => ({ limit: () => ({ get: () => Promise.resolve({ data: query(state, name, w) }) }) }),
          get: () => Promise.resolve({ data: query(state, name, w) }),
          count: () => Promise.resolve({ total: query(state, name, w).length }),
          // 2026-09：实现已把「条件原子更新」从 `.doc(id).where(cond)`（真实 SDK 上不存在）
          // 统一改为 `collection.where({ _id, ...cond })`。这里按同样的语义处理：
          // 先定位 _id，再逐条核对其余条件算子；全满足才应用并返回 updated:1，
          // 否则 updated:0（调用方据此区分「超限」与「文档不存在」）。
          update: ({ data }) => {
            const cond = w || {};
            const isInc = (x) => x && typeof x === 'object' && x.__op === 'inc';
            const num = (x) => Number(x && (x.n !== undefined ? x.n : x.v));
            const ops = {
              gt: (cur, x) => cur > num(x),
              lt: (cur, x) => cur < num(x),
              gte: (cur, x) => cur >= num(x),
              lte: (cur, x) => cur <= num(x),
              eq: (cur, x) => cur === num(x)
            };
            const condOk = (doc) => Object.keys(cond).every((k) => {
              if (k === '_id') return doc._id === cond[k];
              const c = cond[k];
              if (c && typeof c === 'object' && c.__op) {
                const fn = ops[c.__op];
                return fn ? fn(Number(doc[k]), c) : true;
              }
              return doc[k] === c;
            });
            if (name === 'ai_quota') {
              // ai_quota 是 { [id]: doc } 形态
              const id = cond._id;
              const q = id ? state.quota[id] : null;
              if (!q || !condOk(q)) return Promise.resolve({ stats: { updated: 0 } });
              Object.keys(data || {}).forEach((k) => {
                if (isInc(data[k])) q[k] = (Number(q[k]) || 0) + num(data[k]);
                else q[k] = data[k];
              });
              return Promise.resolve({ stats: { updated: 1 } });
            }
            const hits = query(state, name, {}).filter(condOk);
            hits.forEach(d => Object.keys(data || {}).forEach((k) => {
              if (isInc(data[k])) d[k] = (Number(d[k]) || 0) + num(data[k]);
              else d[k] = data[k];
            }));
            return Promise.resolve({ stats: { updated: hits.length } });
          },
          remove: () => {
            const hits = query(state, name, w);
            state[name] = (state[name] || []).filter(d => !hits.includes(d));
            return Promise.resolve({ stats: { removed: hits.length } });
          }
        })
      };
    }
  };
}

function query(state, name, w) {
  const rows = state[name] || [];
  return rows.filter(row => Object.keys(w || {}).every(k => {
    const cond = w[k];
    if (cond && cond.__op === 'lt') return new Date(row[k]) < new Date(cond.v);
    if (cond && cond.__op === 'gt') return row[k] > cond.n;
    if (cond && cond.__op === 'in') return cond.arr.includes(row[k]);
    return row[k] === cond;
  }));
}

function freshState() {
  return { refunds: {}, quota: {}, errorLogs: [], ai_jobs: [], error_log: [], quota_refunds: [] };
}

// ---- refundQuota 幂等 ----
async function testRefundIdempotent() {
  const state = freshState();
  state.quota['oA_2026-07-26'] = { _id: 'oA_2026-07-26', _openid: 'oA', count: 5 };
  const db = makeDb(state);
  const restore = patchRequire({
    'wx-server-sdk': {
      DYNAMIC_CURRENT_ENV: 'test', init() {},
      getWXContext() { return { OPENID: 'oA' }; }, database() { return db; }
    },
    'node-fetch': () => Promise.reject(new Error('no net'))
  });
  delete require.cache[require.resolve(AI)];
  const ai = require(AI);
  restore();

  const refundQuota = ai._refundQuota;
  assert.strictEqual(typeof refundQuota, 'function', 'refundQuota 需导出以便行为测试');

  const r1 = await refundQuota('oA', '2026-07-26', 'JOB1');
  assert.strictEqual(r1.ok, true);
  assert.strictEqual(r1.refunded, true);
  assert.strictEqual(state.quota['oA_2026-07-26'].count, 4, '首次退款应 -1');

  // 同一 jobId 重复退（重试 / 多个失败分支各调一次）
  for (let i = 0; i < 5; i++) {
    const r = await refundQuota('oA', '2026-07-26', 'JOB1');
    assert.strictEqual(r.ok, true);
    assert.strictEqual(r.alreadyRefunded, true, '重复退款应识别为幂等命中，而不是又退一次');
  }
  assert.strictEqual(state.quota['oA_2026-07-26'].count, 4, '重复调用不得把额度越退越多');

  // 不同 job 各退各的
  await refundQuota('oA', '2026-07-26', 'JOB2');
  assert.strictEqual(state.quota['oA_2026-07-26'].count, 3, '不同 job 是独立的退款');

  // count 已为 0 时不得退成负数
  state.quota['oA_2026-07-26'].count = 0;
  await refundQuota('oA', '2026-07-26', 'JOB3');
  assert.strictEqual(state.quota['oA_2026-07-26'].count, 0, '额度不得退成负数');

  // 退款标记必须带 TTL，否则 quota_refunds 只涨不落
  assert.ok(state.refunds['refund:JOB1'].exp > Date.now(), '退款标记需带 exp 供 TTL 清理');
  assert.strictEqual(state.refunds['refund:JOB1']._openid, 'oA', '需带 _openid 供注销清理');

  assert.strictEqual((await refundQuota('', '2026-07-26', 'X')).ok, false, '无 openid 直接失败');
}

// ---- 卡死 solving job 清扫 ----
function loadCleanup(state) {
  const db = makeDb(state);
  const restore = patchRequire({
    'wx-server-sdk': {
      DYNAMIC_CURRENT_ENV: 'test', init() {},
      getWXContext() { return { OPENID: 'oA' }; },
      database() { return db; },
      deleteFile: async () => ({ fileList: [] })
    }
  });
  delete require.cache[require.resolve(CLEANUP)];
  const mod = require(CLEANUP);
  restore();
  return mod;
}

async function testSweepStuckJobs() {
  const state = freshState();
  const long = new Date(Date.now() - 60 * 60 * 1000);   // 1 小时前 = 卡死
  const fresh = new Date(Date.now() - 60 * 1000);       // 1 分钟前 = 正在跑
  state.quota['oA_2026-07-26'] = { _id: 'oA_2026-07-26', _openid: 'oA', count: 3 };
  state.ai_jobs = [
    { _id: 'J_STUCK', _openid: 'oA', status: 'solving', quotaState: 'charged', quotaDate: '2026-07-26', updatedAt: long },
    { _id: 'J_RUNNING', _openid: 'oA', status: 'solving', quotaState: 'charged', quotaDate: '2026-07-26', updatedAt: fresh },
    { _id: 'J_DONE', _openid: 'oA', status: 'done', quotaState: 'charged', quotaDate: '2026-07-26', updatedAt: long },
    { _id: 'J_UNCHARGED', _openid: 'oA', status: 'solving', quotaState: 'none', quotaDate: '2026-07-26', updatedAt: long }
  ];

  const cleanup = loadCleanup(state);
  const T = cleanup._test;
  assert.ok(T && typeof T.sweepStuckSolvingJobs === 'function', 'sweep 需导出以便行为测试');

  const r = await T.sweepStuckSolvingJobs(100);
  assert.strictEqual(r.scanned, 1, '只应扫到超时且 quotaState=charged 的 solving job');
  assert.strictEqual(r.refunded, 1);
  assert.strictEqual(state.quota['oA_2026-07-26'].count, 2, '卡死 job 的额度应被退回');

  const stuck = state.ai_jobs.find(j => j._id === 'J_STUCK');
  assert.strictEqual(stuck.status, 'failed', '卡死 job 应标 failed，前端才不会一直转圈');
  assert.strictEqual(stuck.quotaState, 'refunded', 'quotaState 必须推进，避免下次重复退');

  // 正在跑的 / 已完成的 / 没扣费的都不许动
  assert.strictEqual(state.ai_jobs.find(j => j._id === 'J_RUNNING').status, 'solving',
    `未超过 ${T.SOLVING_STUCK_MIN} 分钟的任务不得被误杀`);
  assert.strictEqual(state.ai_jobs.find(j => j._id === 'J_DONE').quotaState, 'charged');
  assert.strictEqual(state.ai_jobs.find(j => j._id === 'J_UNCHARGED').status, 'solving');

  // 再扫一次：J_STUCK 已不满足条件，额度不会二次退
  const r2 = await T.sweepStuckSolvingJobs(100);
  assert.strictEqual(r2.scanned, 0);
  assert.strictEqual(state.quota['oA_2026-07-26'].count, 2, '重复清扫不得二次退款');
}

// 清扫与用户侧链路共用同一幂等键 → 两边各退一次也只扣减一次
async function testSweepSharesIdempotencyKeyWithUserPath() {
  const state = freshState();
  state.quota['oA_2026-07-26'] = { _id: 'oA_2026-07-26', _openid: 'oA', count: 3 };
  // 用户侧链路已经退过 J_X
  state.refunds['refund:J_X'] = { _id: 'refund:J_X', _openid: 'oA' };
  state.ai_jobs = [{
    _id: 'J_X', _openid: 'oA', status: 'solving', quotaState: 'charged',
    quotaDate: '2026-07-26', updatedAt: new Date(Date.now() - 3600000)
  }];

  const cleanup = loadCleanup(state);
  const r = await cleanup._test.sweepStuckSolvingJobs(100);
  assert.strictEqual(r.alreadyRefunded, 1, '应识别为已退过');
  assert.strictEqual(r.refunded, 0);
  assert.strictEqual(state.quota['oA_2026-07-26'].count, 3, '清扫不得在用户侧已退的基础上再退一次');
  assert.strictEqual(state.ai_jobs[0].quotaState, 'refunded', '仍需把状态推进，终结卡死态');
}

// 2026-09 新增：vision_running 占位 job（扣费后进程被杀会停在这个状态）也纳入卡死清扫；
// 且 job 带 refundKey 时，清扫退款占位必须用 refund:<refundKey>（与同步链路同键）。
async function testSweepVisionRunningAndRefundKey() {
  const state = freshState();
  state.quota['oA_2026-07-26'] = { _id: 'oA_2026-07-26', _openid: 'oA', count: 3 };
  state.ai_jobs = [
    {
      _id: 'J_VISION_STUCK', _openid: 'oA', status: 'vision_running', quotaState: 'charged',
      quotaDate: '2026-07-26', refundKey: 'sync-abc123', updatedAt: new Date(Date.now() - 3600000)
    }
  ];

  const cleanup = loadCleanup(state);
  const r = await cleanup._test.sweepStuckSolvingJobs(100);
  assert.strictEqual(r.scanned, 1, 'vision_running 卡死 job 应被扫到');
  assert.strictEqual(r.refunded, 1);
  assert.strictEqual(state.quota['oA_2026-07-26'].count, 2);
  assert.ok(state.refunds['refund:sync-abc123'],
    '退款占位必须用 refund:<refundKey>（与扣费链路/超时退款同键，杜绝双键双退）');
  assert.strictEqual(state.ai_jobs[0].status, 'failed');
  assert.strictEqual(state.ai_jobs[0].quotaState, 'refunded');
}

async function testSweepExpiredReadyJobs() {
  const state = freshState();
  const now = new Date();
  const expired = new Date(now.getTime() - 60 * 60 * 1000);
  state.quota['oA_2026-07-26'] = { _id: 'oA_2026-07-26', _openid: 'oA', count: 1 };
  state.ai_jobs = [
    {
      _id: 'J_READY_EXPIRED', _openid: 'oA', status: 'vision_ready', quotaState: 'charged',
      quotaDate: '2026-07-26', updatedAt: expired, expiresAt: expired
    },
    {
      _id: 'J_DONE_EXPIRED', _openid: 'oA', status: 'completed', quotaState: 'consumed',
      quotaDate: '2026-07-26', updatedAt: expired, expiresAt: expired
    },
    {
      _id: 'J_NO_OWNER', _openid: '', status: 'vision_ready', quotaState: 'charged',
      quotaDate: '2026-07-26', updatedAt: expired, expiresAt: expired
    }
  ];

  const cleanup = loadCleanup(state);
  const result = await cleanup._test.sweepExpiredChargedJobs(state.ai_jobs.slice(), now);
  assert.strictEqual(result.scanned, 2, '只处理过期且仍处于 charged 的任务');
  assert.strictEqual(result.refunded, 1, '未启动的过期任务必须退回额度');
  assert.strictEqual(result.failed, 1, '无法确认用户的任务必须保留并报告失败');
  assert.strictEqual(state.quota['oA_2026-07-26'].count, 0);

  const ready = state.ai_jobs.find(job => job._id === 'J_READY_EXPIRED');
  assert.strictEqual(ready.status, 'failed');
  assert.strictEqual(ready.quotaState, 'refunded');
  assert.ok(result.safeRows.some(job => job._id === 'J_READY_EXPIRED'));
  assert.ok(result.safeRows.some(job => job._id === 'J_DONE_EXPIRED'));

  const noOwner = state.ai_jobs.find(job => job._id === 'J_NO_OWNER');
  assert.strictEqual(noOwner.status, 'vision_ready', '退款失败必须恢复原状态供下次重试');
  assert.strictEqual(noOwner.quotaState, 'charged');
  assert.ok(!result.safeRows.some(job => job._id === 'J_NO_OWNER'), '退款失败的任务不得删除');
}

// ---- 2026-09 审计：占位 add 的非冲突型失败（DB 抖动）不得被当成「已退过」静默吞掉 ----
async function testRefundPlaceholderTransientFailure() {
  const state = freshState();
  state.quota['oA_2026-07-26'] = { _id: 'oA_2026-07-26', _openid: 'oA', count: 5 };
  state.failRefundIds = new Set(['refund:JOBX']);
  const db = makeDb(state);
  const restore = patchRequire({
    'wx-server-sdk': {
      DYNAMIC_CURRENT_ENV: 'test', init() {},
      getWXContext() { return { OPENID: 'oA' }; }, database() { return db; }
    }
  });
  const QR = require('../cloudfunctions/common/lib/quota-refund');
  restore();

  const r = await QR.refund(db, 'oA', '2026-07-26', 'JOBX');
  assert.strictEqual(r.ok, false, '非冲突错误必须返回失败，不能假装已退过');
  assert.strictEqual(r.reason, 'placeholder_failed');
  assert.strictEqual(state.quota['oA_2026-07-26'].count, 5, '占位失败时不得扣减退款');
  assert.ok(state.errorLogs.some(x => x.type === 'quota_refund_placeholder_failed'),
    '必须落 error_log 留痕（清扫器下一轮按同键重试）');

  // 冲突型错误仍是「已退过」语义
  state.failRefundIds = null;
  state.refunds['refund:JOBZ'] = { _id: 'refund:JOBZ' };
  const dup = await QR.refund(db, 'oA', '2026-07-26', 'JOBZ');
  assert.strictEqual(dup.alreadyRefunded, true);
}

// ---- 清扫遇退款基础设施失败：job 必须恢复原状态供下一轮重试 ----
async function testSweepRefundTransientFailureRetainsJob() {
  const state = freshState();
  const long = new Date(Date.now() - 60 * 60 * 1000);
  state.quota['oA_2026-07-26'] = { _id: 'oA_2026-07-26', _openid: 'oA', count: 3 };
  state.failRefundIds = new Set(['refund:J_Y']);
  state.ai_jobs = [{
    _id: 'J_Y', _openid: 'oA', status: 'solving', quotaState: 'charged',
    quotaDate: '2026-07-26', updatedAt: long
  }];

  const cleanup = loadCleanup(state);
  const r = await cleanup._test.sweepStuckSolvingJobs(100);
  assert.strictEqual(r.failed, 1, '占位 add 失败应计为 failed');
  assert.strictEqual(r.refunded, 0);
  assert.strictEqual(state.quota['oA_2026-07-26'].count, 3, '不得误退');
  assert.strictEqual(state.ai_jobs[0].status, 'solving', '退款失败必须恢复原状态供下次清扫重试');
  assert.strictEqual(state.ai_jobs[0].quotaState, 'charged');
}

(async () => {
  await testRefundIdempotent();
  await testSweepStuckJobs();
  await testSweepSharesIdempotencyKeyWithUserPath();
  await testSweepVisionRunningAndRefundKey();
  await testSweepExpiredReadyJobs();
  await testRefundPlaceholderTransientFailure();
  await testSweepRefundTransientFailureRetainsJob();
  console.log('ai quota refund idempotent + stuck sweep ok');
})().catch(e => { console.error(e); process.exit(1); });
