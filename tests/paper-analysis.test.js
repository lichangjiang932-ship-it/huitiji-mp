// paper-analysis.test.js · 单次试卷分析（按次付费 op:paperDiagnose）
// 行为：依赖注入 mock ctx 跑 paper-diagnose 工厂，验证「缺图 / 越权 / 无次数 / 成功」四条主路径；
// 接线：静态断言计费(vipOrder)、路由(aiAnalyzeWrong)、前端入口/页面齐全。
const assert = require('assert');
const fs = require('fs');
const path = require('path');

const createPaperDiagnose = require('../cloudfunctions/aiAnalyzeWrong/paper-diagnose.js');

const REPORT = {
  total: 2,
  questions: [
    { no: '1', verdict: '对' },
    { no: '2', verdict: '错', errorType: '计算错误', problem: '算错了', knowledge: '两位数加减' }
  ],
  weakKnowledge: ['两位数加减'],
  summary: '整体不错，计算需细心',
  suggestions: ['每天 5 道计算题限时练']
};

function makeDb(user) {
  const usersData = user ? [user] : [];
  const txCol = {
    doc: () => ({
      get: async () => ({ data: user }),
      update: async () => ({})
    })
  };
  return {
    command: { inc: (n) => ({ $inc: n }) },
    serverDate: () => new Date(),
    collection: () => ({
      where: () => ({ limit: () => ({ get: async () => ({ data: usersData }) }) }),
      doc: () => ({ get: async () => ({ data: user || null }), update: async () => ({ stats: { updated: 1 } }) }),
      add: async () => ({ _id: 'pa1' })
    }),
    runTransaction: async (fn) => { await fn({ collection: () => txCol }); }
  };
}

function makeCtx(user, overrides) {
  return Object.assign({
    db: makeDb(user),
    cloud: { downloadFile: async () => ({ fileContent: Buffer.from([0xff, 0xd8, 0xff]) }), openapi: {} },
    API_KEY: 'k',
    BASE_URL: 'https://api.example.com/v1',
    MODEL: 'mimo-test',
    PROVIDER: 'test',
    TS: { check: async () => ({ ok: true }) },
    callChatCompletions: async () => ({ ok: true, status: 200, json: async () => ({ choices: [{ message: { content: '{}' } }] }), text: async () => '' }),
    tryParseAIJson: () => ({ ok: true, parsed: REPORT }),
    cleanString: (v, max) => String(v == null ? '' : v).slice(0, max),
    cleanStringArray: (v, maxItems) => (Array.isArray(v) ? v.map(String).slice(0, maxItems) : []),
    isAllowedBaseUrl: () => true,
    inferImageMime: () => 'image/jpeg',
    isOwnedPathStrict: () => true,
    guardNotDeleting: async () => null, assertNotDeleting: async () => {},
    RL: { allow: async () => true }
  }, overrides || {});
}

const OWNED = 'cloud://env/paper-analysis/o1/a.jpg';

(async () => {
  // ① 缺图片 → missing_param
  {
    const pd = createPaperDiagnose(makeCtx(null));
    const r = await pd.handlePaperDiagnose({ op: 'paperDiagnose', fileIDs: [] }, 'o1');
    assert.strictEqual(r.ok, false);
    assert.strictEqual(r.code, 'missing_param');
  }

  // ② 越权 fileID（路径非本人）→ permission_denied，且不扣次数
  {
    const pd = createPaperDiagnose(makeCtx({ _id: 'u1', paperAnalysisCredits: 5 }, { isOwnedPathStrict: () => false }));
    const r = await pd.handlePaperDiagnose({ op: 'paperDiagnose', fileIDs: ['cloud://env/paper-analysis/OTHER/x.jpg'] }, 'o1');
    assert.strictEqual(r.code, 'permission_denied');
  }

  // ③ 无次数 → no_credit（用户无 credits）
  {
    const pd = createPaperDiagnose(makeCtx(null)); // 用户查询为空
    const r = await pd.handlePaperDiagnose({ op: 'paperDiagnose', fileIDs: [OWNED] }, 'o1');
    assert.strictEqual(r.ok, false);
    assert.strictEqual(r.code, 'no_credit');
  }

  // ④ 成功：扣 1 次 → AI 逐题报告整形正确
  {
    const pd = createPaperDiagnose(makeCtx({ _id: 'u1', paperAnalysisCredits: 2 }));
    const r = await pd.handlePaperDiagnose({ op: 'paperDiagnose', fileIDs: [OWNED] }, 'o1');
    assert.strictEqual(r.ok, true, 'happy path 应 ok');
    assert.strictEqual(r.report.total, 2);
    assert.strictEqual(r.report.correct, 1);
    assert.strictEqual(r.report.wrong, 1);
    assert.strictEqual(r.report.questions.length, 2);
    assert.strictEqual(r.report.questions[1].errorType, '计算错误');
  }
  console.log('paper-diagnose 四路径 ok');

  // —— 接线静态断言 ——
  const read = (p) => fs.readFileSync(path.join(__dirname, p), 'utf8');

  const vip = read('../cloudfunctions/vipOrder/index.js');
  assert.ok(/orderType:\s*'paperAnalysis'/.test(vip), 'vipOrder 应建 paperAnalysis 订单');
  assert.ok(/grantPaperCreditForOrder/.test(vip), 'vipOrder 应有按次发货函数');
  assert.ok(/runTransaction/.test(vip), '按次发货应走事务保证幂等');
  assert.ok(/op === 'paperAnalysisInfo'/.test(vip), 'vipOrder 应有 paperAnalysisInfo op');
  assert.ok(/paper_analysis_once/.test(vip), 'vipOrder 应含道具 id paper_analysis_once');

  const xpay = read('../cloudfunctions/vipOrder/xpay.js');
  assert.ok(/XPAY_PRICE_PAPER_ANALYSIS/.test(xpay), 'xpay 应读取单次试卷分析价格环境变量');
  assert.ok(/payInfraReady/.test(xpay), 'xpay 应暴露 payInfraReady（与 VIP configured 解耦）');

  const idx = read('../cloudfunctions/aiAnalyzeWrong/index.js');
  assert.ok(/op === 'paperDiagnose'/.test(idx), 'aiAnalyzeWrong 应路由 paperDiagnose');
  assert.ok(idx.indexOf("op === 'paperDiagnose'") < idx.indexOf('requireVipOrTrial'),
    'paperDiagnose 必须在 vip-gate 之前分流（按次付费不需 VIP）');

  const routes = read('../miniprogram/utils/routes.js');
  assert.ok(/paperAnalysis/.test(routes), 'routes 应有 paperAnalysis');
  const app = read('../miniprogram/app.json');
  assert.ok(/paper-analysis\/paper-analysis/.test(app), 'app.json 应注册 paper-analysis 页面');
  const profile = read('../miniprogram/pages/profile/profile.js');
  assert.ok(/paperAnalysis/.test(profile), 'profile 菜单应有单次试卷分析入口');

  ['js', 'json', 'wxml', 'wxss'].forEach((ext) => {
    assert.ok(fs.existsSync(path.join(__dirname, '../miniprogram/packageTool/paper-analysis/paper-analysis.' + ext)),
      'paper-analysis.' + ext + ' 应存在');
  });
  console.log('paper-analysis 接线 ok');
})().catch((e) => { console.error(e); process.exit(1); });
