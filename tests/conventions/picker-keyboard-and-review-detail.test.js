// 回归：AI 复习方案更详细（知识点选择器透明修复见 picker-aitext-paper.test.js）
const assert = require('assert');
const fs = require('fs');
const path = require('path');
function read(p) { return fs.readFileSync(path.join(__dirname, '../..', p), 'utf8'); }

// —— AI 复习方案更详细（2026-06-02 升级 stages/goal/risks）——（拆分后在 text-ops.js）
const cloud = read('cloudfunctions/aiAnalyzeWrong/index.js') + '\n' + read('cloudfunctions/aiAnalyzeWrong/text-ops.js');
assert.ok(/stages 是核心交付物/.test(cloud),
  '复习方案 prompt 应把 stages 列为核心交付物（阶段化可执行）');
assert.ok(/priorities 3-5 条/.test(cloud) && /stages 3-5 个阶段/.test(cloud),
  'prompt 应规定各部分条数（priorities + stages 数量）');
assert.ok(/点名到具体学科和知识点/.test(cloud),
  'prompt 应要求点名具体学科/知识点');
assert.ok(/不要自己写日期，按天数编号即可/.test(cloud),
  'stages label 不写自定日期（按天数编号）');
assert.ok(/max_tokens: 3600/.test(cloud),
  'reviewPlan max_tokens 应上调到 3600 以容纳 stages/goal/risks');

console.log('picker keyboard + review detail ok');
