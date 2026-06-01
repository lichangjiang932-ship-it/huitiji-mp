// 回归：① 知识点选择器透明(换 always-embed 同层渲染) ② AI 多题答案换行排版
//       ③ 组卷 PDF 去掉每题「学科·年级」标签
const assert = require('assert');
const fs = require('fs');
const path = require('path');
function read(p) { return fs.readFileSync(path.join(__dirname, '..', p), 'utf8'); }

// —— ① knowledge-picker：always-embed 同层渲染（撤回失败的 sheet-lift）——
const kpWxml = read('miniprogram/components/knowledge-picker/index.wxml');
assert.ok(/always-embed="\{\{true\}\}"/.test(kpWxml), 'input 应用 always-embed 同层渲染防透明');
assert.ok(/adjust-position="\{\{false\}\}"/.test(kpWxml), '仍保留 adjust-position=false');
assert.ok(!/bindfocus="onFocus"/.test(kpWxml) && !/style="\{\{sheetStyle\}\}"/.test(kpWxml),
  '撤回 sheet-lift（没奏效且更乱）');
const kpJs = read('miniprogram/components/knowledge-picker/index.js');
assert.ok(!/onFocus\(e\)/.test(kpJs) && !/sheetStyle/.test(kpJs), 'js 移除 sheet-lift 残留');
const kpWxss = read('miniprogram/components/knowledge-picker/index.wxss');
assert.ok(/\.mask\{[^}]*align-items:flex-end/.test(kpWxss), 'mask 恢复 flex-end');
assert.ok(!/\.sheet\{position:absolute/.test(kpWxss), 'sheet 不再绝对定位');

// —— ② AI 多题答案换行排版 ——
const cloud = read('cloudfunctions/aiAnalyzeWrong/index.js');
assert.ok(/多道题之间用换行符/.test(cloud), 'prompt 应要求多题之间换行分段');
const detailWxss = read('miniprogram/pages/detail/detail.wxss');
assert.ok(/\.ans-line \{[^}]*white-space: pre-wrap/.test(detailWxss),
  '答案/思路行应 white-space:pre-wrap 保留换行');

// —— ③ 组卷 PDF 去掉每题学科·年级标签 ——
const gp = read('cloudfunctions/generatePaper/index.js');
assert.ok(!/\[w\.subject, w\.grade\]\.filter\(Boolean\)\.join\(' · '\)/.test(gp),
  '不应再为每题拼「学科·年级」meta');
assert.ok(!/fillColor\('#888'\)\.text\(meta/.test(gp),
  '不应再渲染每题学科·年级小标签');

console.log('picker + ai text + paper ok');
