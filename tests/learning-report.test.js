// learning-report.test.js · 学情报告（op='learningReport'）
//  ① buildReportDigest：从错题聚合出 学科分布 / 错因构成 / 掌握·薄弱 / 逾期 / 薄弱知识点
//  ② buildReportSystemPrompt：家长向 + 含 JSON 结构字段
const assert = require('assert');
const Module = require('module');

// 样本错题：数学3(其中2道粗心+1道概念不清，2道从未练) + 英语1(已掌握)；1道逾期
const sampleWrongs = [
  { subject: '数学', practiced: 0, errorType: 'careless', knowledge: ['一元二次方程'] },
  { subject: '数学', practiced: 2, lastCorrect: false, errorType: 'concept', knowledgePoints: ['函数'] },
  { subject: '英语', practiced: 5, lastCorrect: true, mastery: 90, knowledge: ['时态'] },
  { subject: '数学', practiced: 0, errorType: 'careless', nextReviewAt: new Date(Date.now() - 86400000).toISOString(), knowledge: ['一元二次方程'] }
];

function chain(data) {
  const c = { where: () => c, field: () => c, orderBy: () => c, limit: () => c, get: async () => ({ data }) };
  return c;
}
const cloudStub = {
  DYNAMIC_CURRENT_ENV: 't', init() {},
  getWXContext() { return { OPENID: 'o1' }; },
  database() {
    return {
      command: { gt: () => ({}), inc: () => ({}), lt: () => ({}) },
      serverDate: () => new Date(),
      collection() { return chain(sampleWrongs); }
    };
  },
  openapi: null
};

const original = Module.prototype.require;
Module.prototype.require = function (id) {
  if (id === 'wx-server-sdk') return cloudStub;
  if (id === 'node-fetch') return () => Promise.reject(new Error('no net'));
  return original.apply(this, arguments);
};

(async () => {
  try {
    delete require.cache[require.resolve('../cloudfunctions/aiAnalyzeWrong/index.js')];
    const ai = require('../cloudfunctions/aiAnalyzeWrong/index.js');
    assert.strictEqual(typeof ai._buildReportDigest, 'function', '_buildReportDigest 应导出');
    assert.strictEqual(typeof ai._buildReportSystemPrompt, 'function', '_buildReportSystemPrompt 应导出');

    const d = await ai._buildReportDigest('o1');
    assert.strictEqual(d.total, 4, '错题总数应为 4');
    assert.ok(/数学 3 道/.test(d.text), '学科分布应含「数学 3 道」');
    assert.ok(/英语 1 道/.test(d.text), '学科分布应含「英语 1 道」');
    assert.ok(/粗心 2 道/.test(d.text), '错因构成应含「粗心 2 道」');
    assert.ok(/概念不清 1 道/.test(d.text), '错因构成应含「概念不清 1 道」');
    assert.ok(/一元二次方程/.test(d.text), '薄弱知识点应含「一元二次方程」');
    assert.ok(/逾期未复习 1 道/.test(d.text), '复习坚持应含「逾期未复习 1 道」');

    const prompt = ai._buildReportSystemPrompt('七年级');
    assert.ok(/家长/.test(prompt), '应为家长向');
    assert.ok(/七年级/.test(prompt), '应带入年级');
    ['summary', 'weakAreas', 'whyWrong', 'nextSteps', 'encouragement'].forEach(k => {
      assert.ok(prompt.includes(k), `JSON 结构应含字段 ${k}`);
    });

    // 无错题 → total 0（前端据此提示先去收集）
    const cloudEmpty = Object.assign({}, cloudStub, { database() { return { command: {}, serverDate: () => new Date(), collection() { return chain([]); } }; } });
    Module.prototype.require = function (id) {
      if (id === 'wx-server-sdk') return cloudEmpty;
      if (id === 'node-fetch') return () => Promise.reject(new Error('no net'));
      return original.apply(this, arguments);
    };
    delete require.cache[require.resolve('../cloudfunctions/aiAnalyzeWrong/index.js')];
    const ai2 = require('../cloudfunctions/aiAnalyzeWrong/index.js');
    assert.strictEqual((await ai2._buildReportDigest('o1')).total, 0, '无错题应 total 0');
  } finally {
    Module.prototype.require = original;
  }
  console.log('learning-report ok');
})().catch((e) => { console.error(e); process.exit(1); });
