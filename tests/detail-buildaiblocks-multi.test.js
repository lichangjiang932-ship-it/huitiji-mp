// 回归护栏（教师视角 R1/R3/R4）：detail-helpers.js 的 buildAiBlocks 多题分块判定。
//
// R1 必驳：一道【单题】若 AI 把讲解写成「1. 设x 2. 列方程 3. 解得」分步编号，
//   绝不能被判成多题（否则详情页弹假的「本图共 N 道题」、答案与思路脱节）。
// R3：answer 合并写（"甲、乙"）+ explain 分题 → 仍按单题，answer 不变成无主孤块。
// R4：answer 带引言「解：1. 甲 2. 乙」→ 应能拆成多题（前言并入首段，不丢字）。
//
// 2026-09 改造：原实现从源码里正则抽取 buildAiBlocks 函数体、用 new Function 执行
// （因为当时签名是 (answer, explain, count) 且函数体是自包含的）。本次重写后该函数已经
// 依赖模块级的 FM / singleBlock / blocksWithHtml，抽取式注入不再成立，改为**直接 require 真实模块**——
// detail-helpers 只依赖 format-math + math-render（都是纯函数，无 wx），可以在 node 里直接跑。
// 这比源码抽取更强：测的是真正被页面调用的那份代码。
//
// 新增护栏（本次改动引入的能力）：
//   * 多题时「第N题：」前缀的步骤要分派到对应题的卡片，不再全局堆在末尾
//   * 多题但 answer 没分段时，count 用权威题数兜底（徽章不再消失）

const assert = require('assert');
const path = require('path');

const root = path.join(__dirname, '..');
const { buildAiBlocks } = require(path.join(root, 'miniprogram', 'pages', 'detail', 'detail-helpers.js'));

// ---------- R1：单题 + 分步编号 explain（最常见，必驳回归点）----------
{
  const r = buildAiBlocks('x=4, y=6', '1. 设两数为x和y。 2. 列方程 x+y=10。 3. 解得 x=4,y=6。');
  assert.strictEqual(r.count, 0, 'R1: 单题分步explain 必须判为单题(count=0)，不弹假「共N题」');
  assert.strictEqual(r.blocks.length, 1, 'R1: 单题应只有 1 块');
  assert.strictEqual(r.blocks[0].no, '', 'R1: 单题块 no 为空');
  assert.strictEqual(r.blocks[0].answer, 'x=4, y=6', 'R1: 答案完整保留在该块');
  assert.ok(r.blocks[0].explain.includes('设两数') && r.blocks[0].explain.includes('解得'),
    'R1: explain 整段保留、不被拆散与答案脱节');
  assert.ok(r.blocks[0].answerHtml, '每块必须带 answerHtml（rich-text 渲染用）');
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

// ================= 2026-09 新增：步骤按题归位 =================
// 事故背景：一张卷子 6 道题时，所有 steps 原本全局堆在答案卡末尾，学生无法判断
// 「这条步骤是哪道题的」。现在带「第N题：」前缀的步骤要分派到对应题的卡片。
{
  const steps = [
    '第1题：先移项',
    '第1题：再合并同类项',
    '第2题：代入求根公式',
    '第2题：验算判别式',
    '第3题：画图辅助'
  ];
  const r = buildAiBlocks('第1题：甲 第2题：乙 第3题：丙', '第1题：A 第2题：B 第3题：C', 3, steps);
  assert.strictEqual(r.count, 3);
  assert.deepStrictEqual(r.blocks[0].steps, ['先移项', '再合并同类项'], '第1题只拿自己的步骤，且剥掉题号前缀');
  assert.deepStrictEqual(r.blocks[1].steps, ['代入求根公式', '验算判别式'], '第2题只拿自己的步骤');
  assert.deepStrictEqual(r.blocks[2].steps, ['画图辅助'], '第3题只拿自己的步骤');
  // 每条都带 html（wxml 直接循环 blk.stepsHtml）
  assert.strictEqual(r.blocks[0].stepsHtml.length, 2);
  assert.ok(r.blocks[0].stepsHtml[0], 'stepsHtml 必须预渲染');
}

// 无题号前缀的步骤（模型没分段）→ 不重复挂到每题，也不误挂第1题：
// 单独回传 commonStepsHtml，由调用方在题卡之后渲染一次「整体步骤」。
{
  const r = buildAiBlocks('第1题：甲 第2题：乙', '第1题：A 第2题：B', 2, ['通用步骤一', '通用步骤二']);
  assert.deepStrictEqual(r.blocks[0].steps, [], '未分题的步骤不应挂进第1题卡片（会让人误以为是第1题的）');
  assert.deepStrictEqual(r.blocks[1].steps, [], '也不应在每题重复');
  assert.deepStrictEqual(r.commonSteps, ['通用步骤一', '通用步骤二'], '必须原样回传 commonSteps，内容不能丢');
  assert.strictEqual(r.commonStepsHtml.length, 2, 'commonStepsHtml 必须预渲染');
}

// 题号对不上（步骤写了第7题但只有 2 道题）→ 也不丢，并入 commonSteps
{
  const r = buildAiBlocks('第1题：甲 第2题：乙', '第1题：A 第2题：B', 2, ['第7题：孤立的步骤']);
  assert.deepStrictEqual(r.blocks[0].steps, [], '认领不到题号的步骤不硬塞进第1题');
  assert.strictEqual(r.commonSteps.length, 1, '认领不到题号的步骤要进 commonSteps，不能丢');
}

// 单题时步骤原样保留（不进分组逻辑）
{
  const r = buildAiBlocks('x=1', '思路', 1, ['第一步', '第二步']);
  assert.strictEqual(r.blocks.length, 1);
  assert.deepStrictEqual(r.blocks[0].steps, ['第一步', '第二步'], '单题步骤原样保留');
}

// ================= 2026-09 新增：answer 没分段时 count 用权威题数兜底 =================
// 否则徽章「本图共 N 道题，已逐题讲解」不显示，学生不知道这图里有几道题。
{
  const r = buildAiBlocks('答案是 C', '思路：-4<y<0 所以 -1<x<2', 6);
  assert.strictEqual(r.count, 6, 'answer 未分段时 count 应取权威题数 6（徽章不能消失）');
  assert.ok(r.blocks.length >= 1, '至少给出一块，不能因为没分段就整块消失');
  assert.ok(r.blocks[0].answer.includes('C'), '未分段的整段答案要保留');
}

// count 取「权威题数」与「实际块数」的较大值：分段比权威值多时以实际为准
{
  const r = buildAiBlocks('第1题：甲 第2题：乙 第3题：丙', '第1题：A 第2题：B 第3题：C', 2);
  assert.strictEqual(r.count, 3, '实际块数 3 > 权威 2 时应取 3（不能让第3题没徽章）');
}

// 只有 explain 分出来的题也要出卡片（answer 漏了那题）
{
  const r = buildAiBlocks('第1题：甲', '第1题：A 第2题：B', 2);
  const nos = r.blocks.map(b => b.no).sort();
  assert.deepStrictEqual(nos, ['1', '2'], 'answer 漏掉的第2题也要出卡片（否则那题凭空消失）');
  const b2 = r.blocks.find(b => b.no === '2');
  assert.strictEqual(b2.answer, '', '第2题答案为空但要保留 explain');
  assert.ok(b2.explain.includes('B'));
}

console.log('detail buildAiBlocks multi-detection (R1/R3/R4 + 权威count + 步骤归位) ok');
