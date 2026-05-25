// tests/question-type-grouping.test.js · audit5 Batch C (适配 PDF 版)
// 验证：
//   1. normalizeQuestionType 别名匹配
//   2. groupByType 排序 + 连续编号 + 缺字段归"其他"
//   3. renderPDF 默认分组开启, 返回合法 PDF Buffer (smoke)
//   4. cleanSettings 默认 groupByType=true, 显式 false 才关
const assert = require('assert');
const Module = require('module');

const orig = Module.prototype.require;
Module.prototype.require = function (id) {
  if (id === 'wx-server-sdk') {
    return {
      DYNAMIC_CURRENT_ENV: 'dynamic',
      init: () => {},
      database: () => ({ command: { in: () => ({}), lt: () => ({}), inc: () => ({}) }, serverDate: () => new Date() }),
      getWXContext: () => ({ OPENID: 'test' }),
      uploadFile: async () => ({ fileID: 'cloud://x' }),
      getTempFileURL: async () => ({ fileList: [] }),
      deleteFile: async () => ({})
    };
  }
  if (/_shared\/constants$/.test(id) || /_shared\/text-sec$/.test(id) || /_shared\/clamp$/.test(id) || /_shared\/rate-limit$/.test(id) || /_shared\/account-guard$/.test(id) || /_shared\/ai-consent$/.test(id) || /_shared\/cleanString$/.test(id)) {
    try { return orig.apply(this, arguments); } catch (_) { return {}; }
  }
  return orig.apply(this, arguments);
};

const path = require('path');
const gp = require(path.join(__dirname, '..', 'cloudfunctions', 'generatePaper', 'index.js'));
const cs = require(path.join(__dirname, '..', 'cloudfunctions', 'composeAndSave', 'index.js'));
let ai;
try { ai = require(path.join(__dirname, '..', 'cloudfunctions', 'aiAnalyzeWrong', 'index.js')); } catch (e) { ai = null; }

Module.prototype.require = orig;

// === 1) normalizeQuestionType ===
if (ai && ai._normalizeQuestionType) {
  const nz = ai._normalizeQuestionType;
  assert.strictEqual(nz('单选'), '单选');
  assert.strictEqual(nz('选择题'), '单选');
  assert.strictEqual(nz('多选题'), '多选');
  assert.strictEqual(nz('是非题'), '判断');
  assert.strictEqual(nz('解答大题'), '解答');
  assert.strictEqual(nz('应用题'), '应用');
  assert.strictEqual(nz('看图填空'), '填空');
  assert.strictEqual(nz('阅读理解'), '阅读');
  assert.strictEqual(nz('习作'), '作文');
  assert.strictEqual(nz('古诗鉴赏'), '其他');
  assert.strictEqual(nz(''), '其他');
  assert.strictEqual(nz(undefined), '其他');
}

// === 2) groupByType 排序 + 编号 + 未知归'其他' ===
const wrongs = [
  { _id: 'a', questionType: '解答', ocrText: 'A' },
  { _id: 'b', questionType: '单选', ocrText: 'B' },
  { _id: 'c', questionType: '单选', ocrText: 'C' },
  { _id: 'd', /* 无类型 */ ocrText: 'D' },
  { _id: 'e', questionType: '填空', ocrText: 'E' },
  { _id: 'f', questionType: '不在枚举内', ocrText: 'F' }
];
const groups = gp._groupByType(wrongs);
// 出现顺序：单选 → 填空 → 解答 → 其他
assert.deepStrictEqual(groups.map(g => g.type), ['单选','填空','解答','其他']);
// 单选组内顺序 = b, c
assert.deepStrictEqual(groups[0].items.map(x => x.w._id), ['b','c']);
// 全卷连续编号：b=1, c=2, e=3, a=4, d=5, f=6
const idx = {};
groups.forEach(g => g.items.forEach(it => { idx[it.w._id] = it.idx; }));
assert.deepStrictEqual(idx, { b:1, c:2, e:3, a:4, d:5, f:6 });

// === 3) renderPDF smoke (PDF 是二进制, 只验合法 PDF magic header) ===
(async () => {
  const buf = await gp._renderPDF({ title: 'T', settings: {} }, wrongs);
  assert.ok(Buffer.isBuffer(buf), '_renderPDF 应返 Buffer');
  assert.strictEqual(buf.slice(0, 4).toString(), '%PDF', 'PDF magic header 应是 %PDF');
  assert.ok(buf.length > 500, 'PDF 体积应 > 500B');

  // 关掉分组也能跑
  const buf2 = await gp._renderPDF({ title: 'T', settings: { groupByType: false } }, wrongs);
  assert.ok(Buffer.isBuffer(buf2) && buf2.slice(0, 4).toString() === '%PDF');

  // 卷末答案 + 解析模式也能跑
  const buf3 = await gp._renderPDF(
    { title: 'T', settings: { withExplain: true, answerPos: '卷末' } },
    [
      { _id: 'a', questionType: '单选', ocrText: 'Q1', aiAnswer: 'A', aiExplain: '因为A' },
      { _id: 'b', questionType: '解答', ocrText: 'Q2', aiAnswer: 'B', aiExplain: '因为B' }
    ]
  );
  assert.ok(Buffer.isBuffer(buf3) && buf3.slice(0, 4).toString() === '%PDF');

  // === 4) cleanSettings 默认开/显式关 ===
  assert.strictEqual(cs._cleanSettings({}).groupByType, true, '默认开');
  assert.strictEqual(cs._cleanSettings({ groupByType: false }).groupByType, false, '显式关');
  assert.strictEqual(cs._cleanSettings({ groupByType: true }).groupByType, true);

  console.log('question-type grouping ok (PDF 适配版)');
})().catch(e => { console.error(e); process.exit(1); });
