// tests/ai-job-sig-failfast.test.js
//
// 回归护栏：job 签名密钥缺失必须 fail-fast（ai_sig_unconfigured），且必须发生在
// vision 扣费 / solve 消费之前。背景（2026-09 审计 P0）：cloudbase-ai 模式允许无
// DEEPSEEK_API_KEY 正常跑 vision，而 job 签名取 API key 当 secret——key 缺失时
// sign 恒空串、valid 恒 false，出现「vision 正常跑、扣了费、solve 恒 ai_job_invalid」
// 的全站讲题瘫痪，额度只能等 15 分钟清扫才退。
const assert = require('assert');
const Module = require('module');

function patchRequire(stubMap) {
  const original = Module.prototype.require;
  Module.prototype.require = function (id) {
    if (Object.prototype.hasOwnProperty.call(stubMap, id)) return stubMap[id];
    return original.apply(this, arguments);
  };
  return () => { Module.prototype.require = original; };
}

function makeDb() {
  const empty = { get: () => Promise.resolve({ data: [] }), count: () => Promise.resolve({ total: 0 }) };
  function chain() {
    return {
      field: () => chain(), orderBy: () => chain(), limit: () => chain(),
      get: () => Promise.resolve({ data: [] }),
      count: () => Promise.resolve({ total: 0 }),
      update: () => Promise.resolve({ stats: { updated: 0 } }),
      remove: () => Promise.resolve({ stats: { removed: 0 } })
    };
  }
  return {
    command: {},
    serverDate: () => new Date(),
    collection() {
      return {
        doc() {
          return { get: () => Promise.resolve({ data: null }), update: () => Promise.resolve({}), set: () => Promise.resolve({}) };
        },
        where() { return chain(); },
        add: () => Promise.resolve({ _id: 'x' })
      };
    },
    runTransaction(fn) {
      return Promise.resolve(fn({ collection: () => ({ doc: () => ({ get: () => Promise.resolve({ data: null }) }) }) }));
    }
  };
}

const cloudStub = {
  DYNAMIC_CURRENT_ENV: 'test',
  init() {},
  getWXContext() { return { OPENID: 'oTEST1' }; },
  database() { return makeDb(); }
};

// 保持 cloudbase-ai 默认配置（默认 base URL 即 tencentmaas → 无 key 也算「已配置」），
// 这样才能复现「vision 可跑、签名无密钥」的原始事故形态。
delete process.env.DEEPSEEK_API_KEY;
delete process.env.DEEPSEEK_BASE_URL;
delete process.env.AI_JOB_SIG_SECRET;

let restore = patchRequire({
  'wx-server-sdk': cloudStub,
  'node-fetch': () => Promise.reject(new Error('no network in test'))
});
delete require.cache[require.resolve('../cloudfunctions/aiAnalyzeWrong/index.js')];
const ai = require('../cloudfunctions/aiAnalyzeWrong/index.js');

(async () => {
  try {
    // 1. 无任何密钥：solveExtracted 在查 job 之前就 fail-fast
    const r1 = await ai.main({ op: 'solveExtracted', jobId: 'j1' });
    assert.strictEqual(r1.ok, false);
    assert.strictEqual(r1.code, 'ai_sig_unconfigured', `got ${JSON.stringify(r1)}`);

    // 2. 配了独立签名密钥：放行到 job 查询（stub db 无 job → ai_job_missing）
    process.env.AI_JOB_SIG_SECRET = 'test-sig-secret';
    delete require.cache[require.resolve('../cloudfunctions/aiAnalyzeWrong/index.js')];
    const ai2 = require('../cloudfunctions/aiAnalyzeWrong/index.js');
    const r2 = await ai2.main({ op: 'solveExtracted', jobId: 'j1' });
    assert.strictEqual(r2.code, 'ai_job_missing', `got ${JSON.stringify(r2)}`);
    delete process.env.AI_JOB_SIG_SECRET;

    // 3. 签名本身：有 secret 可 roundtrip；secret 缺失 sign 空串、valid 恒 false（fail-closed）
    const AIJob = require('../cloudfunctions/aiAnalyzeWrong/_shared/ai-job-signature');
    const job = { _openid: 'oTEST1', status: 'vision_ready', quotaState: 'charged' };
    const sig = AIJob.sign(job, job.status, job.quotaState, null, '', '', 'secret-x');
    assert.ok(sig && sig.length > 0);
    assert.strictEqual(AIJob.valid({ ...job, signature: sig }, 'secret-x'), true);
    assert.strictEqual(AIJob.sign(job, job.status, job.quotaState, null, '', '', ''), '');
    assert.strictEqual(AIJob.valid({ ...job, signature: '' }, ''), false);
    assert.strictEqual(AIJob.valid({ ...job, signature: sig }, 'secret-y'), false, '换密钥旧签名必须失效');

    console.log('ai-job-sig-failfast ok');
  } finally {
    restore();
  }
})().catch(e => { console.error(e); process.exit(1); });
