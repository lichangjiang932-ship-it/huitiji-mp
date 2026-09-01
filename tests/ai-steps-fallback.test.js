// steps 兜底行为测试：修复「AI 解析成功但没有解题步骤」
//
// 线上场景（2026-09-01 用户报告）：第一次点 AI 讲题 →「停止等待」（cancelled）→
// 第二次复用 vision_ready job 解析成功 → 前端却没有「步骤」区块。
//
// 根因：steps 为空数组时前端 wx:if="{{ai.steps && ai.steps.length}}" 整块隐藏。
// 云端三条路径会产出「answer/explain 非空 + steps=[]」的结果：
//   a) 模型把 steps 输出成单个字符串 → cleanStringArray 对非数组返回 []
//   b) max_tokens 截断 + tryRepairTruncatedJson 贪心截断丢尾部字段（schema 顺序
//      answer→explain→steps→plan，explain 幸存 steps 被截没最常见）
//   c) 模型单纯漏输出 steps
// 修复：coerceStepsArray（字符串切回数组）+ deriveStepsFromText（explain 拆条兜底）
//      两处收口（finalizeSolverResult 两段式 + callAIAndShape legacy 单发），
//      兜底命中一律置 needsReview 让前端亮「可能不完整」。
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

const cloudStub = {
  DYNAMIC_CURRENT_ENV: 'test',
  init() {},
  getWXContext() { return { OPENID: 'oTEST' }; },
  database() {
    return {
      command: { inc: () => ({}), gt: () => ({}), lt: () => ({}), in: () => ({}), exists: () => ({}) },
      serverDate() { return new Date(); },
      collection() {
        return {
          doc() {
            return {
              get: () => Promise.resolve({ data: null }),
              update: () => Promise.resolve({ stats: { updated: 1 } }),
              set: () => Promise.resolve({}),
            };
          },
          where() {
            return {
              field: () => ({ orderBy: () => ({ limit: () => ({ get: () => Promise.resolve({ data: [] }) }) }) }),
              orderBy: () => ({ limit: () => ({ get: () => Promise.resolve({ data: [] }) }) }),
              limit: () => ({ get: () => Promise.resolve({ data: [] }) }),
              get: () => Promise.resolve({ data: [] }),
              update: () => Promise.resolve({ stats: { updated: 1 } }),
              remove: () => Promise.resolve({ stats: { removed: 0 } }),
            };
          },
          add: () => Promise.resolve({ _id: 'x' }),
        };
      },
    };
  },
};

const _restore = patchRequire({
  'wx-server-sdk': cloudStub,
  'node-fetch': () => Promise.reject(new Error('no network in unit test')),
});
delete require.cache[require.resolve('../cloudfunctions/aiAnalyzeWrong/index.js')];
const ai = require('../cloudfunctions/aiAnalyzeWrong/index.js');

let pass = 0;
function step(name, fn) { fn(); pass++; console.log(`  ok ${pass} - ${name}`); }

// ---- a) coerceStepsArray：字符串形态切回数组 ----
step('a1) 句读字符串按句切回数组', () => {
  const out = ai._coerceStepsArray('先求出 x 等于 3。再代入原式验证。所以答案是 3。');
  assert.deepStrictEqual(out, ['先求出 x 等于 3。', '再代入原式验证。', '所以答案是 3。']);
});
step('a2) 数组输入原样透传（不破坏正常链路）', () => {
  const arr = ['第一步', '第二步'];
  assert.strictEqual(ai._coerceStepsArray(arr), arr);
});
step('a3) 缺失/空白输入返回空数组', () => {
  assert.deepStrictEqual(ai._coerceStepsArray(undefined), []);
  assert.deepStrictEqual(ai._coerceStepsArray('   '), []);
});
step('a4) 非字符串非数组（对象）原样透传给 cleanStringArray 兜成 []', () => {
  const obj = { weird: true };
  assert.strictEqual(ai._coerceStepsArray(obj), obj);
});

// ---- b) deriveStepsFromText：explain 按句拆条 ----
step('b1) 正常 explain 拆成多条', () => {
  const out = ai._deriveStepsFromText('这是一道一元二次方程题。先用判别式判断根的情况。再求根公式求解。');
  assert.deepStrictEqual(out, ['这是一道一元二次方程题。', '先用判别式判断根的情况。', '再求根公式求解。']);
});
step('b2) 剥掉列表前缀（- • 1. 2)），短句(<4字)过滤', () => {
  const out = ai._deriveStepsFromText('1. 先看条件；2. 列方程；3. 解');
  assert.deepStrictEqual(out.length, 2, JSON.stringify(out));
  assert.ok(out.every(s => !/^[0-9]/.test(s)), '序号应被剥掉');
});
step('b3) 无句读的长文本整段当一条', () => {
  const out = ai._deriveStepsFromText('这是一段没有任何句读边界但是内容足够长的解题思路说明文字');
  assert.deepStrictEqual(out.length, 1);
});
step('b4) 空/过短输入返回空数组', () => {
  assert.deepStrictEqual(ai._deriveStepsFromText(''), []);
  assert.deepStrictEqual(ai._deriveStepsFromText(null), []);
  assert.deepStrictEqual(ai._deriveStepsFromText('太短'), []);
});

// ---- c) finalizeSolverResult 收口（两段式主路径）----
// 直接用导出的底层函数拼装同款逻辑不可行（finalizeSolverResult 未导出），
// 走 exports.main 全链路（含 vip-gate）：mock db 返回 vision_ready job + VIP 用户 + 完成态更新，
// mock callChatCompletions 返回无 steps 的 solver JSON，断言结果 steps 非空且 needsReview=true。
function makeDb(state) {
  const _ = {
    inc: (n) => ({ __op: 'inc', n }), gt: (v) => ({ __op: 'gt', v }),
    lt: (v) => ({ __op: 'lt', v }), in: (a) => ({ __op: 'in', a }),
    exists: (e) => ({ __op: 'exists', e })
  };
  const jobs = state.jobs;
  const matches = (row, w) => Object.keys(w).every(k => {
    const c = w[k];
    if (c && c.__op === 'in') return c.a.includes(row[k]);
    if (c && c.__op === 'exists') return c.e ? row[k] != null : row[k] == null;
    if (c && c.__op === 'gt') return row[k] > c.v;
    if (c && c.__op === 'lt') return row[k] < c.v;
    return row[k] === c;
  });
  return {
    command: _,
    serverDate: () => new Date(),
    collection(name) {
      if (name === 'ai_jobs') {
        return {
          doc: (id) => ({ get: async () => ({ data: jobs.find(j => j._id === id) || null }) }),
          where: (w) => ({
            update: async ({ data }) => {
              const hits = jobs.filter(j => matches(j, w));
              hits.forEach(j => Object.assign(j, data));
              return { stats: { updated: hits.length } };
            },
            remove: async () => ({ stats: { removed: 0 } }),
            get: async () => ({ data: jobs.filter(j => matches(j, w)) }),
            limit: () => ({ get: async () => ({ data: jobs.filter(j => matches(j, w)) }) })
          }),
          add: async () => ({ _id: 'new' })
        };
      }
      // users 集合：VIP 有效（vip + 未过期 vipExpireAt）→ vip-gate 放行
      if (name === 'users') {
        return {
          doc: () => ({ get: async () => ({ data: null }), update: async () => ({ stats: { updated: 1 } }) }),
          where: () => ({
            limit: () => ({ get: async () => ({ data: [{ _id: 'u1', _openid: 'oA', vip: true, vipExpireAt: new Date(Date.now() + 86400000) }] }) }),
            update: async () => ({ stats: { updated: 1 } }),
            get: async () => ({ data: [{ _id: 'u1', _openid: 'oA', vip: true, vipExpireAt: new Date(Date.now() + 86400000) }] })
          }),
          add: async () => ({ _id: 'x' })
        };
      }
      return {
        doc: () => ({ get: async () => ({ data: null }), update: async () => ({ stats: { updated: 1 } }) }),
        where: () => ({
          limit: () => ({ get: async () => ({ data: [] }) }),
          update: async () => ({ stats: { updated: 1 } }),
          get: async () => ({ data: [] })
        }),
        add: async () => ({ _id: 'x' })
      };
    }
  };
}

function loadAI(state, solverJson) {
  process.env.DEEPSEEK_API_KEY = 'test-secret';
  const restore2 = patchRequire({
    'wx-server-sdk': {
      DYNAMIC_CURRENT_ENV: 'test', init() {},
      getWXContext() { return { OPENID: 'oA' }; }, database() { return makeDb(state); },
      // msgSecCheck v2：不抛异常即 pass（风险内容才抛 87014），让 runAIOutputSecCheck 正常放行
      openapi: { security: { msgSecCheck: async () => ({ result: { suggest: 'pass' } }) } }
    },
  // 注意：callChatCompletions 走 response.text() 再由 responseFromText 包成 {json,text}，
  // mock 必须让 text() 返回完整 JSON 字符串，只给 json() 会被 JSON.parse('') 打成 ai_bad_response。
  'node-fetch': async () => {
    const body = JSON.stringify({ choices: [{ message: { content: solverJson } }], usage: {} });
    return { ok: true, status: 200, json: async () => JSON.parse(body), text: async () => body };
  }
  });
  delete require.cache[require.resolve('../cloudfunctions/aiAnalyzeWrong/index.js')];
  const mod = require('../cloudfunctions/aiAnalyzeWrong/index.js');
  restore2();
  return mod;
}

const VISION_FIXTURE = {
  title: '一元一次方程', subject: '数学', questionType: '解答',
  questionCount: 1, problemText: '解方程 2x + 3 = 11', questions: [],
  knowledge: ['一元一次方程'], visionAnswer: 'x = 4', visionExplain: '移项求解',
  visionSteps: [], referenceAnswer: '', errorType: '', figureRect: null, uncertainCount: 0
};

let _signFn = null;
function freshJob() {
  const now = Date.now();
  const job = {
    _id: 'J1', _openid: 'oA', status: 'vision_ready', quotaState: 'charged',
    quotaDate: '2026-09-01', wrongId: 'w1', userGrade: '', hasReference: false,
    vision: VISION_FIXTURE, visionProvider: 'p', visionModel: 'm',
    createdAt: new Date(now), updatedAt: new Date(now),
    expiresAt: new Date(now + 30 * 60 * 1000), signature: null
  };
  // 首次 loadAI 后缓存签名函数（secret 来自 DEEPSEEK_API_KEY=test-secret，固定值）
  if (_signFn) job.signature = _signFn(job, 'vision_ready', 'charged');
  return job;
}

// 签名函数依赖 API_KEY 存在与否——测试环境无 key，sign/valid 需要能自洽。
// aiJobSignature 用 VISION_CONFIG.API_KEY || SOLVER_CONFIG.API_KEY；测试 stub 无 key，
// 先跑一次真实链路验证 sign→valid 闭环（secret 为 undefined 时 HMAC 也能工作）。
async function testSolveExtractedStepsFallback() {
  // 先加载一次模块，缓存签名函数（secret=DEEPSEEK_API_KEY 环境变量，模块加载时读取）
  _signFn = loadAI({ jobs: [] }, '{}')._aiJobSignature;

  // c1) solver JSON 的 steps 是字符串 → coerce 成数组，needsReview 不置（非降级，数据完整）
  {
    const state = { jobs: [freshJob()] };
    const solverJson = JSON.stringify({
      answer: 'x = 4', explain: '移项得 2x = 8，两边除以 2。',
      steps: '先把 3 移到右边得 2x = 8。再两边同除以 2 得 x = 4。',
      plan: ['多练移项'], modelAgreement: 'single', comparisonNote: '', answerMatch: ''
    });
    const mod = loadAI(state, solverJson);
    const r = await mod.main({ op: 'solveExtracted', jobId: 'J1' });
    assert.strictEqual(r.ok, true, '链路应成功: ' + JSON.stringify(r).slice(0, 200));
    assert.ok(Array.isArray(r.steps) && r.steps.length >= 2,
      '字符串 steps 应 coerce 成数组, 实际: ' + JSON.stringify(r.steps));
    assert.strictEqual(r.needsReview, false, 'coerce 不是降级，数据完整');
  }

  // c2) solver JSON 完全没有 steps → explain 拆条兜底 + needsReview=true
  {
    const state = { jobs: [freshJob()] };
    const solverJson = JSON.stringify({
      answer: 'x = 4', explain: '先移项把常数挪到右边。再两边同除以未知数系数。',
      plan: ['多练'], modelAgreement: 'single', comparisonNote: '', answerMatch: ''
    });
    const mod = loadAI(state, solverJson);
    const r = await mod.main({ op: 'solveExtracted', jobId: 'J1' });
    assert.strictEqual(r.ok, true);
    assert.ok(Array.isArray(r.steps) && r.steps.length >= 2,
      'steps 缺失应从 explain 拆条兜底, 实际: ' + JSON.stringify(r.steps));
    assert.strictEqual(r.needsReview, true, 'explain 兜底属降级交付，必须置 needsReview');
    assert.strictEqual(r.aiAnswer, undefined, 'sanity');
  }

  // c3) steps 与 explain 都缺 → vision.visionSteps 兜底（本 fixture 为空则 steps 保持 []，
  //     但 OK 结果仍返回，不因 steps 空而失败——前端还有 explain 展示）
  {
    const state = { jobs: [freshJob()] };
    const solverJson = JSON.stringify({
      answer: 'x = 4', explain: '', plan: [], modelAgreement: 'single', comparisonNote: '', answerMatch: ''
    });
    const mod = loadAI(state, solverJson);
    const r = await mod.main({ op: 'solveExtracted', jobId: 'J1' });
    assert.strictEqual(r.ok, true);
    assert.deepStrictEqual(r.steps, [], 'vision fixture 无步骤时保持空');
  }

  // c4) 正常数组 steps：行为零回归 + needsReview 不被误置
  {
    const state = { jobs: [freshJob()] };
    const solverJson = JSON.stringify({
      answer: 'x = 4', explain: '移项求解。',
      steps: ['移项得 2x = 8', '两边除以 2 得 x = 4'],
      plan: ['巩固'], modelAgreement: 'single', comparisonNote: '', answerMatch: ''
    });
    const mod = loadAI(state, solverJson);
    const r = await mod.main({ op: 'solveExtracted', jobId: 'J1' });
    assert.strictEqual(r.ok, true);
    assert.deepStrictEqual(r.steps, ['移项得 2x = 8', '两边除以 2 得 x = 4']);
    assert.strictEqual(r.needsReview, false);
  }
}

(async () => {
  await testSolveExtractedStepsFallback();
  console.log('ai steps fallback ok');
})().catch(e => { console.error(e); process.exit(1); });
