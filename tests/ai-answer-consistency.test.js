// ai-answer-consistency.test.js · 选择题 answer 与思路结论自洽
// 纯函数测试 reconcileChoiceAnswer + 静态校验 prompt/接线。
const assert = require('assert');
const fs = require('fs');
const path = require('path');

const { reconcileChoiceAnswer, lastFinalChoice } = require('../cloudfunctions/aiAnalyzeWrong/answer-consistency.js');

// ① 截图 bug 场景：answer=(B) 但思路「所以选 (D)」→ 对齐为 (D)
{
  const p = { answer: '(B)', explain: '由图可知…∠DOE=∠BOE-∠BOD=65°-40°=25°。所以选 (D)。', steps: [] };
  const r = reconcileChoiceAnswer(p);
  assert.strictEqual(r.changed, true);
  assert.strictEqual(r.from, 'B');
  assert.strictEqual(r.to, 'D');
  assert.strictEqual(p.answer, '(D)', '保留括号格式，只换字母');
}

// ② 已一致 → 不动
{
  const p = { answer: 'D', explain: '推导得 25°，所以选 D' };
  assert.strictEqual(reconcileChoiceAnswer(p).changed, false);
  assert.strictEqual(p.answer, 'D');
}

// ③ steps 里的结论也认
{
  const p = { answer: 'A', explain: '', steps: ['先求各角', '∠DOE=25°，故选 C'] };
  const r = reconcileChoiceAnswer(p);
  assert.strictEqual(r.changed, true);
  assert.strictEqual(p.answer, 'C');
}

// ④ 多题 → 不碰（逐题对齐太脆）
{
  const p = { answer: '1. A\n2. B', explain: '第1题选A；第2题所以选C' };
  assert.strictEqual(reconcileChoiceAnswer(p).changed, false);
}

// ⑤ 解答题（answer 非单一选项）→ 不碰
{
  const p = { answer: 'x = 3，y = -2', explain: '解方程组得 x=3' };
  assert.strictEqual(reconcileChoiceAnswer(p).changed, false);
}

// ⑥ 思路里没有明确结论 → 不碰
{
  const p = { answer: 'B', explain: '这道题考查邻补角，需要先算出各角度' };
  assert.strictEqual(reconcileChoiceAnswer(p).changed, false);
}

// ⑦ lastFinalChoice：排除「选项A」等干扰，取最后的结论
assert.strictEqual(lastFinalChoice('先排除选项 A、B，再分析所以选 D'), 'D');
assert.strictEqual(lastFinalChoice('正确答案是 C'), 'C');
assert.strictEqual(lastFinalChoice('无明确结论'), '');

console.log('ai-answer-consistency 函数 ok');

// 静态接线
const idx = fs.readFileSync(path.join(__dirname, '../cloudfunctions/aiAnalyzeWrong/index.js'), 'utf8');
assert.ok(/reconcileChoiceAnswer/.test(idx), 'index 应调用 reconcileChoiceAnswer');
assert.ok(/answer 必须与 explain\/steps|与思路选出的选项矛盾/.test(idx), 'prompt 应要求 answer 与思路结论一致');

console.log('ai-answer-consistency 接线 ok');
