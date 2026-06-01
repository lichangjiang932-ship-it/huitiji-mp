// 回归：AI 复习方案更详细（知识点选择器透明修复见 picker-aitext-paper.test.js）
const assert = require('assert');
const fs = require('fs');
const path = require('path');
function read(p) { return fs.readFileSync(path.join(__dirname, '..', p), 'utf8'); }

// —— AI 复习方案更详细 ——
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
