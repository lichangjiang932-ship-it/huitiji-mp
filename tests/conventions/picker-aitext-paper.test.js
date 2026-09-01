// 回归：① 知识点选择器键盘适配（v3 布局位移，勿回退前两版） ② AI 多题答案换行排版
//       ③ 组卷 PDF 去掉每题「学科·年级」标签
const assert = require('assert');
const fs = require('fs');
const path = require('path');
function read(p) { return fs.readFileSync(path.join(__dirname, '../..', p), 'utf8'); }

// —— ① knowledge-picker 键盘适配病史（三版方案，本节钉死 v3）——
// v1 sheet-lift（CSS transform 抬升）：原生回退 input 不跟随 transform → 输入框"透明浮空"，撤回；
// v2 always-embed 强制同层：安卓真机 fixed+scroll-view 下面板整层不渲染（2026-06-12 视频复现），撤回；
// v3 mask padding-bottom 布局位移：纯布局，同层/原生两种 input 都跟随，无强制同层。
const kpWxml = read('miniprogram/components/knowledge-picker/index.wxml');
assert.ok(!/always-embed=/.test(kpWxml),
  'v2 撤回：不得再 always-embed 强制同层（安卓真机面板整层不渲染；注释里提及病史不算）');
assert.ok(/adjust-position="\{\{false\}\}"/.test(kpWxml), '仍保留 adjust-position=false（防整页顶起）');
assert.ok(/padding-bottom:\{\{kbHeight\}\}px/.test(kpWxml),
  'mask 应用 padding-bottom 布局位移（不用 transform）');
assert.ok(/bindkeyboardheightchange="onKbShow"/.test(kpWxml) && /bindfocus="onKbShow"/.test(kpWxml)
  && /bindblur="onKbHide"/.test(kpWxml),
  '键盘高度事件驱动位移（focus/keyboardheightchange 双保险 + blur 复位）');
assert.ok(!/style="\{\{sheetStyle\}\}"/.test(kpWxml), 'v1 撤回：不复活 sheetStyle');
const kpJs = read('miniprogram/components/knowledge-picker/index.js');
assert.ok(/onKbShow\(e\)/.test(kpJs) && /kbHeight/.test(kpJs), 'js 应有键盘高度位移逻辑');
assert.ok(!/sheetStyle/.test(kpJs), 'js 不复活 sheet-lift 残留');
const kpWxss = read('miniprogram/components/knowledge-picker/index.wxss');
assert.ok(/\.mask\{[^}]*align-items:flex-end/.test(kpWxss), 'mask 保持 flex-end');
assert.ok(/\.mask\{[^}]*box-sizing:border-box/.test(kpWxss),
  'mask 需 box-sizing:border-box（padding 位移不得撑出视口）');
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
