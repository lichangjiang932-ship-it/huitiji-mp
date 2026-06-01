// 回归：① 知识点选择器键盘弹起「透明浮空」修复；② AI 复习方案更详细
const assert = require('assert');
const fs = require('fs');
const path = require('path');
function read(p) { return fs.readFileSync(path.join(__dirname, '..', p), 'utf8'); }

// —— ① knowledge-picker 键盘修复 ——
const kpWxml = read('miniprogram/components/knowledge-picker/index.wxml');
assert.ok(/adjust-position="\{\{false\}\}"/.test(kpWxml),
  'input 应关掉 adjust-position（防原生输入框被键盘抬离 sheet）');
assert.ok(/bindfocus="onFocus"/.test(kpWxml) && /bindblur="onBlur"/.test(kpWxml),
  'input 应绑定 focus/blur 以便自己抬高 sheet');
assert.ok(/<view class="sheet" catchtap="" style="\{\{sheetStyle\}\}">/.test(kpWxml),
  'sheet 应有动态 sheetStyle 抬高');
const kpJs = read('miniprogram/components/knowledge-picker/index.js');
assert.ok(/onFocus\(e\)/.test(kpJs) && /onBlur\(\)/.test(kpJs) && /sheetStyle/.test(kpJs),
  'js 应有 onFocus/onBlur 维护 sheetStyle');
assert.ok(/e\.detail && e\.detail\.height/.test(kpJs),
  'onFocus 应取键盘高度抬高 sheet');
const kpWxss = read('miniprogram/components/knowledge-picker/index.wxss');
assert.ok(/\.sheet\{position:absolute/.test(kpWxss),
  'sheet 应绝对定位以便 bottom 抬高');
assert.ok(!/\.mask\{[^}]*align-items:flex-end/.test(kpWxss),
  'mask 不再用 flex-end（改绝对定位）');

// —— ② AI 复习方案更详细 ——
const cloud = read('cloudfunctions/aiAnalyzeWrong/index.js');
assert.ok(/可照着执行的分日\/分阶段安排/.test(cloud),
  '复习方案 prompt 应要求分日/分阶段可执行安排');
assert.ok(/priorities 3-5 条、plan 5-7 条、tips 3-5 条/.test(cloud),
  'prompt 应规定各部分条数（更详细）');
assert.ok(/点名到具体学科和知识点/.test(cloud),
  'prompt 应要求点名具体学科/知识点');
assert.ok(/前端会自动编号/.test(cloud),
  'plan 不写「第N天」避免与前端编号重复');
assert.ok(/max_tokens: 2600/.test(cloud),
  'reviewPlan max_tokens 应上调以容纳更详细输出');

console.log('picker keyboard + review detail ok');
