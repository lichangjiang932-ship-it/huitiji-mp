// 回归：① AI 公式清洗(format-math) ② 熟练度展示百分比按档位对齐
const assert = require('assert');
const fs = require('fs');
const path = require('path');
function read(p) { return fs.readFileSync(path.join(__dirname, '..', p), 'utf8'); }

const FM = require('../miniprogram/utils/format-math.js');

// —— ① 公式清洗 ——
// 截图实际内容（纯文本数学）：* → ×，_{}/^{} → _()/^()
assert.strictEqual(
  FM.format('X(e^(jω)) = (2π) * Σ_{k=-∞}^{∞} X(k)δ(ω - kπ/2)'),
  'X(e^(jω)) = (2π) × Σ_(k=-∞)^(∞) X(k)δ(ω - kπ/2)',
  '间隔乘号转 ×，上下标花括号转圆括号');

// LaTeX 标记清洗
assert.strictEqual(FM.format('$\\frac{1}{2}$'), '(1)/(2)', '\\frac + $ 清洗');
assert.strictEqual(FM.format('\\sqrt{a+b}'), '√(a+b)', '\\sqrt 清洗');
assert.strictEqual(FM.format('\\sum_{k=0}^{N-1}'), 'Σ_(k=0)^(N-1)', '\\sum→Σ 且上下标转括号');
assert.strictEqual(FM.format('\\alpha \\leq \\beta'), 'α ≤ β', '希腊字母/不等号 → Unicode');
assert.strictEqual(FM.format('\\(a \\cdot b\\)'), 'a · b', '行内分隔符 + cdot');
// 集合/分段函数的 { } 必须保留（不能盲删）
assert.strictEqual(
  FM.format('x(n) = {1, n=0,1; 0, 其他}'),
  'x(n) = {1, n=0,1; 0, 其他}',
  '非 LaTeX 花括号（集合/分段）保留');
// markdown 粗体 ** 不应被乘号规则吞掉
assert.strictEqual(
  FM.format('**重点**：a * b'),
  '**重点**：a × b',
  '** 包围的粗体不应被替换成 ×');
assert.strictEqual(
  FM.format('结论：**必背公式** 是 (a + b) * c'),
  '结论：**必背公式** 是 (a + b) × c',
  '中段粗体保留，独立 * 仍转 ×');
assert.strictEqual(
  FM.format('一**二**三**四**五'),
  '一**二**三**四**五',
  '连续粗体段不应被破坏');
// 健壮性
assert.strictEqual(FM.format(null), null, 'null 原样');
assert.strictEqual(FM.format(123), 123, '非字符串原样');
assert.deepStrictEqual(FM.formatList(['$x^{2}$', '\\pi r^2']), ['x^(2)', 'π r^2'], 'formatList 逐条清洗');
assert.strictEqual(FM.formatList('notarray'), 'notarray', 'formatList 非数组原样');

// detail 接入了清洗
const detailJs = read('miniprogram/pages/detail/detail.js');
assert.ok(/require\('\.\.\/\.\.\/utils\/format-math\.js'\)/.test(detailJs), 'detail 应引入 format-math');
assert.ok(/FM\.format\(item\.aiAnswer\)/.test(detailJs) && /FM\.formatList\(item\.aiSteps\)/.test(detailJs),
  'detail 加载时应清洗 AI 文本');
assert.ok(/FM\.format\(patch\.aiAnswer\)/.test(detailJs),
  'AI 解析后展示也应清洗');

// 云端 prompt 加了公式排版规则
const cloud = read('cloudfunctions/aiAnalyzeWrong/index.js');
assert.ok(/手机纯文本可读/.test(cloud) && /严禁 LaTeX/.test(cloud),
  'aiAnalyzeWrong prompt 应要求公式手机可读、禁 LaTeX');

// —— ② 熟练度展示百分比按档位对齐 ——
const M = require('../miniprogram/utils/mastery.js');
assert.strictEqual(M.tierOf({ practiced: 0 }).percent, 0, '完全不懂 = 0%（不再是 30%）');
assert.strictEqual(M.tierOf({ practiced: 0 }).label, '完全不懂', '新题档位为完全不懂');
assert.strictEqual(M.tierOf({ practiced: 1, lastCorrect: true }).percent, 20, '略懂 = 20%');
assert.strictEqual(M.tierOf({ practiced: 5, lastCorrect: true }).percent, 100, '信手拈来 = 100%');
assert.strictEqual(M.percentOfIndex(0), 0, 'percentOfIndex(0)=0');
assert.strictEqual(M.percentOfIndex(5), 100, 'percentOfIndex(5)=100');

// detail 进度条改用 masteryLabel.percent
const detailWxml = read('miniprogram/pages/detail/detail.wxml');
assert.ok(/masteryLabel\.percent/.test(detailWxml), '进度条应用 masteryLabel.percent');
assert.ok(!/item\.mastery \|\| 0\}\}%/.test(detailWxml), '不应再直接展示内部分数为百分比');

console.log('formula + percent ok');
