// 回归：一张图多道题时，AI 讲题应逐题作答（不能只答第一题）。
// 之前 prompt 写「看到一道错题图片」→ 只产出一份答案；ocrText 能识别全部题，
// 但 answer/explain/steps 只覆盖第 1 题。
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const src = fs.readFileSync(
  path.join(__dirname, '../..', 'cloudfunctions/aiAnalyzeWrong/index.js'), 'utf8');

assert.ok(/可能有一道,也可能有多道题/.test(src),
  'prompt 应说明图中可能有多道题');
assert.ok(/逐题作答,绝不能只答第一题/.test(src),
  'prompt 应明确逐题作答、不只答第一题');
assert.ok(/覆盖图中每一道题/.test(src),
  'prompt 应要求覆盖所有题');
assert.ok(/多题逐题写「1\. … 2\. …」/.test(src),
  'answer 字段说明应提示多题逐题写');
// 公式规则仍在（不被本次改动挤掉）
assert.ok(/手机纯文本可读/.test(src) && /严禁 LaTeX/.test(src),
  '公式排版规则仍保留');

// 单模型主解析需保留足够的多题输出预算，同时避免同步云调用超时。
{
  const start = src.indexOf('async function callAIAndShape');
  assert.ok(start >= 0, '应能找到旧版单模型主解析函数');
  const m = src.slice(start).match(/max_tokens:\s*(\d+)/);
  assert.ok(m, '应能找到主解析调用的 max_tokens');
  assert.ok(parseInt(m[1], 10) >= 6000,
    `主解析 max_tokens 应 ≥ 6000 以容多题，实际 ${m[1]}`);
}

console.log('ai multi-question prompt ok');
