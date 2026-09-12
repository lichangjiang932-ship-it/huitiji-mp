// 回归（用户截图反馈 2026-06-04）：AI 公式论文化排版。
// 纯文本公式（format-math 清洗产物）在展示层经 math-render 转 rich-text：
//   z^(-1) → z<sup>-1</sup>、b0 → b<sub>0</sub>、a_n → a<sub>n</sub>；
// DB/云端仍存纯文本，仅 detail 渲染层升级 —— 历史数据同样受益。
const assert = require('assert');
const fs = require('fs');
const path = require('path');
function read(p) { return fs.readFileSync(path.join(__dirname, '..', p), 'utf8'); }

const MR = require('../miniprogram/utils/math-render.js');

// —— 单元：上标 ——
assert.strictEqual(MR.toRichText('z^(-1)'), 'z<sup>-1</sup>', '括号负指数上标');
assert.strictEqual(MR.toRichText('a^2'), 'a<sup>2</sup>', '裸 token 上标');
assert.strictEqual(MR.toRichText('e^(-jk/2)'), 'e<sup>-jk/2</sup>', '复合指数上标');

// —— 单元：下标 ——
assert.strictEqual(MR.toRichText('a_n'), 'a<sub>n</sub>', '裸 token 下标');
assert.strictEqual(MR.toRichText('Σ_(k=0..N-1)'), 'Σ<sub>k=0..N-1</sub>', '求和范围下标');

// —— 单元：系数下标（单字母+数字）——
const h = MR.toRichText('H(z) = (b0 + b1 × z^(-1) + b2 × z^(-2)) / (1 - a1 × z^(-1) - a2 × z^(-2))');
assert.ok(h.includes('b<sub>0</sub>') && h.includes('b<sub>1</sub>') && h.includes('a<sub>2</sub>'),
  '系数 b0/b1/a2 应转下标');
assert.ok(h.includes('z<sup>-1</sup>') && h.includes('z<sup>-2</sup>'), 'z 的负指数应转上标');

// —— 单元：上/下标内容不被系数规则二次处理 ——
assert.strictEqual(MR.toRichText('x^(b2)'), 'x<sup>b2</sup>', 'sup 内不应再嵌 sub');

// —— 单元：HTML 转义 / 换行 / 不误伤 ——
assert.strictEqual(MR.toRichText('当 x < 5 且 y > 3'), '当 x &lt; 5 且 y &gt; 3', '比较号必须转义');
assert.strictEqual(MR.toRichText('一行\n二行'), '一行<br/>二行', '换行转 <br/>');
assert.strictEqual(MR.toRichText('先移项再合并同类项'), '先移项再合并同类项', '纯中文不变');
assert.strictEqual(MR.toRichText('mp3 文件'), 'mp3 文件', '多字母+数字英文词不误伤');
assert.strictEqual(MR.toRichText(''), '', '空串');
assert.strictEqual(MR.toRichText(null), '', 'null 兜底');
assert.deepStrictEqual(MR.listToRichText(['a^2', 'b_1']), ['a<sup>2</sup>', 'b<sub>1</sub>'], 'listToRichText');

// —— 静态：detail 接线 ——
const dj = read('miniprogram/pages/detail/detail.js');
assert.ok(/require\('\.\.\/\.\.\/utils\/math-render\.js'\)/.test(dj), 'detail 应引入 math-render');
// buildAiBlocks 已提取到 detail-helpers.js，检查 helpers 有 html 转换
const dh = read('miniprogram/pages/detail/detail-helpers.js');
assert.ok(/blocksWithHtml/.test(dh) && /answerHtml: MR\.toRichText/.test(dh),
  'detail-helpers 的 aiBlocks 应带 answerHtml/explainHtml');
// 2026-09：步骤改为挂在各题卡片里（blk.stepsHtml），不再有全局 aiStepsHtml
assert.ok(/stepsToHtml/.test(dh) && /stepsHtml: stepsToHtml/.test(dh),
  '步骤应有 html 渲染数据（挂在各题卡片上）');
assert.ok(/questionHtml: MR\.toRichText/.test(dj), '自测练习题面应有 html 字段');

const dw = read('miniprogram/pages/detail/detail.wxml');
assert.ok(/nodes="\{\{blk\.answerHtml\}\}"/.test(dw), '答案行应走 rich-text');
assert.ok(/wx:for="\{\{blk\.stepsHtml\}\}"/.test(dw), '步骤应循环各题卡片的 stepsHtml');
assert.ok(/nodes="\{\{practiceQ\.questionHtml\}\}"/.test(dw), '自测题面应走 rich-text');
assert.ok(!/stepfmt/.test(dw), '旧 stepfmt wxs 应移除（编号已在 js 预拼）');

console.log('math-richtext (公式论文化) ok');
