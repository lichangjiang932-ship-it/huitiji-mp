// 回归护栏（教师视角 R1/R3/R4）：detail-helpers.js 的 buildAiBlocks 多题分块判定。
//
// R1 必驳：一道【单题】若 AI 把讲解写成「1. 设x 2. 列方程 3. 解得」分步编号，
//   绝不能被判成多题（否则详情页弹假的「本图共 N 道题」、答案与思路脱节）。
// 关键不变式：是否多题【只看 answer 是否拆出 ≥2 道】，不看 explain 的步骤编号。
// R3：answer 合并写（"甲、乙"）+ explain 分题 → 仍按单题，answer 不变成无主孤块。
// R4：answer 带引言「解：1. 甲 2. 乙」→ 应能拆成多题（前言并入首段，不丢字）。
//
// 直接从 detail-helpers.js 源码抽取 buildAiBlocks 函数体执行，保证测试绑定真实代码、
// 而非复刻逻辑（复刻会和源码漂移，掩盖回归）。

const assert = require('assert');
const fs = require('fs');
const path = require('path');

const root = path.join(__dirname, '..');
const FM = require(path.join(root, 'miniprogram', 'utils', 'format-math.js'));

// --- 从 detail-helpers.js 抽取 function buildAiBlocks(answer, explain, count) { ... } ---
const src = fs.readFileSync(path.join(root, 'miniprogram', 'pages', 'detail', 'detail-helpers.js'), 'utf8');
const startKey = 'function buildAiBlocks(answer, explain, count) {';
const startIdx = src.indexOf(startKey);
assert.ok(startIdx >= 0, 'detail-helpers.js 应包含 function buildAiBlocks(answer, explain, count)');
// 从方法体起始大括号开始做括号配平，截出完整函数体
let i = startIdx + startKey.length - 1; // 指向 '{'
let depth = 0, bodyStart = i + 1, end = -1;
for (; i < src.length; i++) {
  const c = src[i];
  if (c === '{') depth++;
  else if (c === '}') { depth--; if (depth === 0) { end = i; break; } }
}
assert.ok(end > bodyStart, '应能配平抽出 buildAiBlocks 函数体');
const body = src.slice(bodyStart, end);

// 用抽出的函数体构造可调用函数；注入 FM / blocksWithHtml 闭包（源码里是模块级引用）。
// blocksWithHtml 用真实实现等价的最小 stub（加 html 字段），本测试只断言 no/answer/explain/count。
const MR = require(path.join(root, 'miniprogram', 'utils', 'math-render.js'));
const blocksWithHtmlStub = (blocks) => (blocks || []).map(b => ({
  ...b, answerHtml: MR.toRichText(b.answer), explainHtml: MR.toRichText(b.explain)
}));
// eslint-disable-next-line no-new-func
// 注入 count 形参：不传(undefined)→回退启发式(下方 R1/R3/R4 等用例)；传数字→后端权威口径。
const buildAiBlocks = new Function('FM', 'blocksWithHtml', 'answer', 'explain', 'count', body)
  .bind(null, FM, blocksWithHtmlStub);

// ---------- R1：单题 + 分步编号 explain（最常见，必驳回归点）----------
{
  const r = buildAiBlocks('x=4, y=6', '1. 设两数为x和y。 2. 列方程 x+y=10。 3. 解得 x=4,y=6。');
  assert.strictEqual(r.count, 0, 'R1: 单题分步explain 必须判为单题(count=0)，不弹假「共N题」');
  assert.strictEqual(r.blocks.length, 1, 'R1: 单题应只有 1 块');
  assert.strictEqual(r.blocks[0].no, '', 'R1: 单题块 no 为空');
  assert.strictEqual(r.blocks[0].answer, 'x=4, y=6', 'R1: 答案完整保留在该块');
  assert.ok(r.blocks[0].explain.includes('设两数') && r.blocks[0].explain.includes('解得'),
    'R1: explain 整段保留、不被拆散与答案脱节');
}

// ---------- R3：合并答案 + 分题 explain → 单题（答案不成孤块）----------
{
  const r = buildAiBlocks('甲、乙', '第1题考面积 第2题考周长');
  assert.strictEqual(r.count, 0, 'R3: answer 单段 → 按单题');
  assert.strictEqual(r.blocks.length, 1);
  assert.strictEqual(r.blocks[0].answer, '甲、乙', 'R3: 合并答案保留，不落入无题号孤块');
}

// ---------- 单题纯散文 explain（原零回归路径）----------
{
  const r = buildAiBlocks('x=4', '先移项再合并同类项，得到 x=4。');
  assert.strictEqual(r.count, 0);
  assert.ok(r.blocks[0].explain.includes('移项'));
}

// ---------- 真·多题（第N题 答案）应拆并配对 ----------
{
  const r = buildAiBlocks('第1题：甲  第2题：乙  第3题：丙', '第1题：因为A 第2题：由于B 第3题：根据C');
  assert.strictEqual(r.count, 3, '真多题(第N题) 应 3 块');
  assert.strictEqual(r.blocks[0].answer, '甲');
  assert.ok(/因为A/.test(r.blocks[0].explain), '同号 explain 应配对到第1题');
  assert.strictEqual(r.blocks[2].answer, '丙');
}

// ---------- 真·多题（1.2.3. 答案）应拆并配对 ----------
{
  const r = buildAiBlocks('1. 甲\n2. 乙\n3. 丙', '1. 因为甲\n2. 由于乙\n3. 根据丙');
  assert.strictEqual(r.count, 3, '真多题(1.2.3.) 应 3 块');
  assert.strictEqual(r.blocks[1].answer, '乙');
  assert.ok(/由于乙/.test(r.blocks[1].explain));
}

// ---------- R4：答案带冒号引言「解：1. 甲 2. 乙」应拆多题（首段并入前言，不丢字）----------
{
  const r = buildAiBlocks('解：1. 甲 2. 乙', '第1题... 第2题...');
  assert.strictEqual(r.count, 2, 'R4: 带引言的多题答案应拆成 2 块');
  assert.ok(r.blocks[0].answer.includes('甲') && !r.blocks[0].answer.includes('乙'),
    'R4: 第1块含甲、不含乙');
  assert.strictEqual(r.blocks[1].answer, '乙', 'R4: 第2块为乙');
}

// ---------- 防误判：单题含小数，answer="3.14" → 单题 ----------
{
  const r = buildAiBlocks('3.14', '半径 r=1.5，面积 = πr² ≈ 3.14');
  assert.strictEqual(r.count, 0, '小数答案不应被当多题');
  assert.strictEqual(r.blocks[0].answer, '3.14');
}

// ---------- 空 ----------
{
  const r = buildAiBlocks('', '');
  assert.strictEqual(r.count, 0);
  assert.strictEqual(r.blocks.length, 0, '空答案+空讲解 → 无块');
}

// ---------- 后端权威 questionCount===1 → 强制单题（修 #1：一道题被拆成多题）----------
{
  // answer 带「1. 2.」编号，但后端判定就 1 道（含多个证明步骤）→ 不拆，整段保留
  const r = buildAiBlocks('1. 先证S是后继函数 2. 故f原始递归', '推导见上', 1);
  assert.strictEqual(r.count, 0, 'questionCount=1 应强制单题，即便答案带 1. 2. 编号');
  assert.strictEqual(r.blocks.length, 1);
  assert.ok(r.blocks[0].answer.includes('先证S是后继函数') && r.blocks[0].answer.includes('故f原始递归'),
    'questionCount=1 的单块应保留整段答案，不丢后续编号段');
}

// ---------- 后端权威 questionCount>1 → 多题分块 ----------
{
  const r = buildAiBlocks('第1题：甲 第2题：乙', '第1题：A 第2题：B', 2);
  assert.strictEqual(r.count, 2, 'questionCount=2 应多题分块');
}

console.log('detail buildAiBlocks multi-detection (R1/R3/R4 + 权威count) ok');
