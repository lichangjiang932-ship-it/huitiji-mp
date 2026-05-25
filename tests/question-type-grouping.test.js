// tests/question-type-grouping.test.js · audit5 Batch C
// 验证：
//   1. normalizeQuestionType 别名匹配
//   2. groupByType 排序 + 连续编号 + 缺字段归"其他"
//   3. renderHTML 默认 groupByType=true，输出含「一、单选题」「二、解答题」
//   4. groupByType=false 退回平铺
//   5. 卷末同步分组
//   6. cleanSettings 默认 groupByType=true，显式 false 才关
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
  // 截 _shared/constants（aiAnalyzeWrong 引用）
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

// === 3) renderHTML 默认分组 ===
const html = gp._renderHTML({ title: 'T', settings: {} }, wrongs);
assert.ok(html.includes('一、单选题（共 2 题）'), '应有「一、单选题（共 2 题）」');
assert.ok(html.includes('二、填空题'), '应有「二、填空题」');
assert.ok(html.includes('三、解答题'), '应有「三、解答题」');
assert.ok(html.includes('四、其他题'), '应有「四、其他题」');
// 编号连续：单选 1.,2. 填空 3. 解答 4. 其他 5.,6.
assert.ok(/>1\.</.test(html) && />6\.</.test(html), '编号 1..6 应全在');

// === 4) groupByType=false 平铺 ===
const html2 = gp._renderHTML({ title: 'T', settings: { groupByType: false } }, wrongs);
assert.ok(!html2.includes('单选题（共'), '关掉分组后不应有大题头');
assert.ok(html2.includes('class="q-num">1.'), '平铺仍按原序 1..6');

// === 5) 卷末分组（withExplain=true） ===
const html3 = gp._renderHTML(
  { title: 'T', settings: { withExplain: true, answerPos: '卷末' } },
  [
    { _id: 'a', questionType: '单选', ocrText: 'Q1', aiAnswer: 'A', aiExplain: '因为A' },
    { _id: 'b', questionType: '解答', ocrText: 'Q2', aiAnswer: 'B', aiExplain: '因为B' }
  ]
);
assert.ok(/tail-section-head[^>]*>一、单选题/.test(html3), '卷末第一组单选题');
assert.ok(/tail-section-head[^>]*>二、解答题/.test(html3), '卷末第二组解答题');
assert.ok(html3.includes('因为A') && html3.includes('因为B'), '解析应出现');

// === 6) cleanSettings 默认开/显式关 ===
assert.strictEqual(cs._cleanSettings({}).groupByType, true, '默认开');
assert.strictEqual(cs._cleanSettings({ groupByType: false }).groupByType, false, '显式关');
assert.strictEqual(cs._cleanSettings({ groupByType: true }).groupByType, true);

console.log('question-type grouping ok');
