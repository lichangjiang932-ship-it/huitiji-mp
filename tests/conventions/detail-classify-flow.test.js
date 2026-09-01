// tests/detail-classify-flow.test.js
// 「快速记录」题分类归档链路的静态守护（防误改回只读徽章）：
//   detail.js  —— onClassifyPick 走 bookOps(add) 建/复用本 + moveWrong 归档
//   detail.json —— 注册 subject-picker 组件
//   detail.wxml —— 分类入口用 item.source === '试题提取' 门控 + 挂 subject-picker
//   moveWrong   —— 从目标本继承 subject/grade（分类归档能带上科目/年级的后端前提）
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const read = (p) => fs.readFileSync(path.join(__dirname, '../..', p), 'utf8');

// —— detail.js ——
const dj = read('miniprogram/pages/detail/detail.js');
assert.ok(/onClassifyPick\s*\(/.test(dj), 'detail.js 应有 onClassifyPick 处理器');
assert.ok(/openClassify\s*\(/.test(dj) && /closeClassify\s*\(/.test(dj),
  'detail.js 应有 openClassify / closeClassify');
assert.ok(/op:\s*['"]add['"]/.test(dj) && /bookOps/.test(dj),
  'onClassifyPick 应调 bookOps op:add 幂等建/复用目标本');
assert.ok(/moveWrong/.test(dj),
  'onClassifyPick 应调 moveWrong 归档（归属类字段禁走 updateWrong）');
assert.ok(/defaultBookName/.test(dj),
  'detail.js 应复用 grade-text.defaultBookName 保证与录题流建同名本');
assert.ok(/normalizeGradeMeta/.test(dj),
  'detail.js 应用 normalizeGradeMeta 归一化年级');
// 编辑/归属类操作应过 VIP 门禁（与 openErrorSheet / onPickQuestionType 一致）
assert.ok(/openClassify\s*\(\)\s*\{\s*if\s*\(!Access\.ensureAccess\(\)\)/.test(dj),
  'openClassify 应先过 Access.ensureAccess 门禁');

// —— detail.json ——
const djson = JSON.parse(read('miniprogram/pages/detail/detail.json'));
assert.ok(djson.usingComponents && djson.usingComponents['subject-picker'] === '/components/subject-picker/index',
  'detail.json 应注册 subject-picker 组件');

// —— detail.wxml ——
const dw = read('miniprogram/pages/detail/detail.wxml');
assert.ok(/item\.source\s*===\s*['"]试题提取['"]/.test(dw),
  'detail.wxml 分类入口应门控快速记录题（source === 试题提取）');
assert.ok(/item\.source\s*===\s*['"]拍照解题['"]/.test(dw),
  'detail.wxml 分类入口也应门控拍照解题题（source === 拍照解题）');
assert.ok(/<subject-picker/.test(dw) && /bind:pick=["']onClassifyPick["']/.test(dw),
  'detail.wxml 应挂 subject-picker 并绑 onClassifyPick');
assert.ok(/bindtap=["']openClassify["']/.test(dw),
  'detail.wxml 分类卡片应绑 openClassify');
// picker 年级初值必须用 stem（classifyGrade），不能直接绑 item.grade（归一化"高二上"命中不到 GRADES）
assert.ok(/initialGrade=["']\{\{classifyGrade\}\}["']/.test(dw),
  'detail.wxml subject-picker initialGrade 应绑 classifyGrade（stem），不可直接用 item.grade');
assert.ok(!/initialGrade=["']\{\{item\.grade\}\}["']/.test(dw),
  'detail.wxml 不应把归一化的 item.grade 直接喂给 picker（会永远回落一年级）');

// —— moveWrong 后端继承（分类归档能带上科目/年级的前提）——
const mw = read('cloudfunctions/moveWrong/index.js');
assert.ok(/metaPatch/.test(mw),
  'moveWrong 应构造 metaPatch 从目标本继承归属字段');
assert.ok(/\.\.\.metaPatch/.test(mw),
  'moveWrong 应把 metaPatch spread 进 wrongs update');
// 守卫：只在目标本该字段非空时继承（防抹掉移进空科目本的题目原有科目/年级）
assert.ok(/if\s*\(\s*tb\.subject\s*\)/.test(mw),
  'moveWrong 应仅在目标本 subject 非空时继承（不抹掉原值）');

console.log('detail-classify-flow ok');
