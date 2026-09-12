// 回归：① AI 多题答案换行排版 ② 组卷 PDF 去掉每题「学科·年级」标签
// 2026-09：原 ① 是 knowledge-picker 键盘适配病史（v1 sheet-lift / v2 always-embed / v3 mask padding
// 三版方案）的静态锁定。该组件零引用，已作为死代码删除，故本节随组件一并移除。
const assert = require('assert');
const fs = require('fs');
const path = require('path');
function read(p) { return fs.readFileSync(path.join(__dirname, '../..', p), 'utf8'); }

assert.ok(!fs.existsSync(path.join(__dirname, '../../miniprogram/components/knowledge-picker')),
  'knowledge-picker 应保持删除状态（零引用，detail.js 已注释说明移除）');

// —— ① AI 多题答案换行排版 ——
const cloud = read('cloudfunctions/aiAnalyzeWrong/index.js');
assert.ok(/多道题之间用换行符/.test(cloud), 'prompt 应要求多题之间换行分段');
const detailWxss = read('miniprogram/pages/detail/detail.wxss');
assert.ok(/\.ans-line \{[^}]*white-space: pre-wrap/.test(detailWxss),
  '答案/思路行应 white-space:pre-wrap 保留换行');

// —— ② 组卷 PDF 去掉每题学科·年级标签 ——
const gp = read('cloudfunctions/generatePaper/index.js');
assert.ok(!/\[w\.subject, w\.grade\]\.filter\(Boolean\)\.join\(' · '\)/.test(gp),
  '不应再为每题拼「学科·年级」meta');
assert.ok(!/fillColor\('#888'\)\.text\(meta/.test(gp),
  '不应再渲染每题学科·年级小标签');

console.log('ai text + paper ok');
