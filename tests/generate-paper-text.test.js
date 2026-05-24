// tests/generate-paper-text.test.js · audit5 Batch B
// 验证 generatePaper renderHTML 文字考卷化：
//   1. 题干优先 ocrText > title > 占位
//   2. withImage=false（默认）不出现 <img>
//   3. withImage=true + imageUrl 才贴图
//   4. withExplain=true 卷末出现【解析】/【步骤】
//   5. 答案优先 aiAnswer > answer
//   6. 答题区 = 6 条 .answer-line
//   7. 表头新增字段：班级/学号/座位
//   8. composeAndSave._cleanSettings 默认 cols=1，withImage/withExplain 默认 false

const assert = require('assert');
const Module = require('module');

// 给两个云函数 mock wx-server-sdk，避免 require 报错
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
      deleteFile: async () => ({}),
    };
  }
  return orig.apply(this, arguments);
};

const path = require('path');
const gp = require(path.join(__dirname, '..', 'cloudfunctions', 'generatePaper', 'index.js'));
const cs = require(path.join(__dirname, '..', 'cloudfunctions', 'composeAndSave', 'index.js'));

Module.prototype.require = orig;

// === 1) 题干优先 ocrText ===
(function ocrText优先() {
  const html = gp._renderHTML(
    { title: 'T', settings: {} },
    [{ _id: 'w1', ocrText: '计算 1+1=', title: '加法', subject: '数学' }]
  );
  assert.ok(html.includes('计算 1+1='), '应渲染 ocrText');
  // 不应再用 title 作主体
  assert.ok(!/q-body[^>]*>加法</.test(html), 'ocrText 存在时不应再用 title 作题干');
})();

// === 2) 缺 ocrText fallback title ===
(function fallbackTitle() {
  const html = gp._renderHTML(
    { title: 'T', settings: {} },
    [{ _id: 'w1', title: '题目标题', subject: '数学' }]
  );
  assert.ok(html.includes('题目标题'), 'ocrText 缺时回退 title');
})();

// === 3) withImage=false 默认不贴图 ===
(function 不贴图() {
  const html = gp._renderHTML(
    { title: 'T', settings: {} },
    [{ _id: 'w1', ocrText: '题文', imageUrl: 'https://example.com/a.png' }]
  );
  assert.ok(!/<img[\s>]/.test(html), '默认 withImage=false 不应出现 <img>');
})();

// === 4) withImage=true 才贴图 ===
(function 贴图开关() {
  const html = gp._renderHTML(
    { title: 'T', settings: { withImage: true } },
    [{ _id: 'w1', ocrText: '题文', imageUrl: 'https://example.com/a.png' }]
  );
  assert.ok(/<img[^>]+src="https:\/\/example\.com\/a\.png"/.test(html), 'withImage=true 应出现 <img>');
})();

// === 5) withExplain 卷末有解析 ===
(function 卷末解析() {
  const html = gp._renderHTML(
    { title: 'T', settings: { withExplain: true, answerPos: '不显示' } },
    [{ _id: 'w1', ocrText: '题', aiAnswer: '2', aiExplain: '因为...', aiSteps: ['第一步', '第二步'] }]
  );
  assert.ok(html.includes('【解析】') && html.includes('因为'), '应含解析');
  assert.ok(html.includes('【步骤】') && html.includes('第一步'), '应含步骤');
})();

// === 6) 答案优先 aiAnswer > answer ===
(function aiAnswer优先() {
  const html = gp._renderHTML(
    { title: 'T', settings: { answerPos: '题后' } },
    [{ _id: 'w1', ocrText: '题', aiAnswer: 'A答', answer: '手填答' }]
  );
  assert.ok(html.includes('A答'), 'aiAnswer 优先展示');
  assert.ok(!html.includes('手填答'), 'aiAnswer 存在时不展示 answer');
})();

// === 7) 答题区 = 6 条 answer-line ===
(function 答题区6行() {
  const html = gp._renderHTML(
    { title: 'T', settings: {} },
    [{ _id: 'w1', ocrText: '题' }]
  );
  const m = html.match(/class="answer-line"/g) || [];
  assert.strictEqual(m.length, 6, '每题 6 条 answer-line');
})();

// === 8) 表头新增字段 ===
(function 表头() {
  const html = gp._renderHTML({ title: 'T', settings: {} }, []);
  assert.ok(html.includes('班级') && html.includes('学号') && html.includes('座位'),
    '表头应含 班级/学号/座位');
})();

// === 9) cleanSettings 默认值 ===
(function 默认settings() {
  const s = cs._cleanSettings({});
  assert.strictEqual(s.cols, 1, '默认单栏');
  assert.strictEqual(s.withImage, false, 'withImage 默认 false');
  assert.strictEqual(s.withExplain, false, 'withExplain 默认 false');
  // 用户传 true 才开
  const s2 = cs._cleanSettings({ withImage: true, withExplain: true, cols: 2 });
  assert.strictEqual(s2.withImage, true);
  assert.strictEqual(s2.withExplain, true);
  assert.strictEqual(s2.cols, 2);
})();

console.log('generate-paper text ok');
