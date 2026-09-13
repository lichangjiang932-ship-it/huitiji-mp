// detail-helpers.js: detail 页纯函数 helpers
//
// 从 detail.js 提取的展示层逻辑：公式论文化（html 转换）、AI 答案分块。
// 这些函数不依赖 page 实例（无 this.setData / this.data），纯输入→输出。
// 提取目的：减小 detail.js 体积，便于独立测试。

const FM = require('../../utils/format-math.js');
const MR = require('../../utils/math-render.js');

// FM.format 清洗后的纯文本再过 math-render，上下标转 rich-text（z^(-1)→z⁻¹、b0→b₀）。
// 云端/DB 仍存纯文本；以下 html 字段只供 <rich-text> 渲染。
function blocksWithHtml(blocks) {
  return (blocks || []).map(b => ({
    ...b,
    answerHtml: MR.toRichText(b.answer),
    explainHtml: MR.toRichText(b.explain),
    stepsHtml: stepsToHtml(b.steps)
  }));
}

// 步骤行编号在 html 里预拼（多题时 AI 已带「第N题：」前缀则不再叠加）
function stepsToHtml(steps) {
  const arr = Array.isArray(steps) ? steps : [];
  return arr.map((s, i) => MR.toRichText(/^第\d+题/.test(s) ? s : (i + 1) + '. ' + s));
}

function planToHtml(plan) {
  const arr = Array.isArray(plan) ? plan : [];
  return arr.map((s, i) => MR.toRichText((i + 1) + '. ' + s));
}

// 单题（最常见）→ 一段 no 为空，等价旧的整段展示，行为不回归。
// commonStepsHtml 必须在所有返回路径上都存在（单题步骤随卡片渲染，无「公共步骤」）：
// detail 页三个调用点都直接 setData 这个字段，undefined 会触发「invalid data field」告警。
function singleBlock(answer, explain, steps) {
  const hasAny = answer || explain || (Array.isArray(steps) && steps.length);
  return {
    blocks: hasAny ? blocksWithHtml([{
      no: '',
      answer: (answer || '').trim(),
      explain: (explain || '').trim(),
      steps: Array.isArray(steps) ? steps : []
    }]) : [],
    count: 0,
    commonStepsHtml: []
  };
}

// 把 AI 答案/讲解/步骤按题号配对成「逐题卡片」结构，供 wxml 逐题渲染。
//
// 2026-09 重写，修两个问题：
//   ① **步骤原本是全局一段、不归属到题**：一张卷子 5-6 道题时，所有步骤堆在答案卡末尾，
//      学生根本对不上「这条步骤是哪道题的」。现在带「第N题：」前缀的步骤会被分派到对应题的卡片里。
//   ② **多题但 answer 没分段时，count 退化成 1**：徽章（「本图共 N 道题，已逐题讲解」）不显示，
//      学生不知道这图里有几道题。现在 count 用「权威题数」与「实际分块数」的较大值。
//
// 输入：
//   answer / explain：AI 文本（多题时应带「第N题：」前缀）
//   count：云端 aiQuestionCount（权威题数；0/undefined = 未知，回退启发式）
//   steps：AI 步骤数组（多题时可能带「第N题：」前缀）
function buildAiBlocks(answer, explain, count, steps) {
  const stepList = Array.isArray(steps) ? steps : [];

  // 分段判定（**R1 关键不变式，勿改**）：是否多题只看 **answer** 是否拆出 ≥2 道。
  //
  // 为什么不能用 explain 判定：单题的讲解天然是「1. 设x  2. 列方程  3. 解得」这种分步编号，
  // 用 explain 判多题会把**每一道单题**都误判成多题 —— 详情页会弹假的「本图共 N 道题」，
  // 而且答案被复制进 N 张卡片、与思路脱节。这条是历史回归点（教师视角 R1/R3），有专门测试锁着。
  //
  // 权威题数（云端 aiQuestionCount）说了算；没有权威值时才回退到 answer 的段数。
  const authoritative = Number(count) || 0;
  const ansSegs = FM.splitQuestions(answer || '');
  const expSegs = FM.splitQuestions(explain || '');
  const multi = authoritative >= 1 ? authoritative > 1 : ansSegs.length > 1;
  if (!multi) return singleBlock(answer, explain, stepList);

  // 步骤按「第N题：」前缀分组。没有前缀的进 commonSteps：模型这次没给步骤分题号，
  // 它们属于「整体解法」——交给调用方在**所有题卡之后单独渲染一次**（返回 commonStepsHtml）。
  // 不挂到每题卡片：挂到每题会重复 N 遍，只挂第1题又会让学生误以为那是第1题的步骤。
  const stepsByNo = {};
  const commonSteps = [];
  stepList.forEach((raw) => {
    const s = String(raw == null ? '' : raw);
    const m = s.match(/^第\s*(\d{1,3})\s*题\s*[：:、.]?\s*/);
    if (m) {
      const k = String(parseInt(m[1], 10));
      (stepsByNo[k] = stepsByNo[k] || []).push(s.slice(m[0].length).trim() || s);
    } else {
      commonSteps.push(s);
    }
  });

  const expByNo = {};
  expSegs.forEach(s => { expByNo[s.no || '_'] = s.text; });

  const blocks = [];
  const seen = {};
  ansSegs.forEach((s) => {
    // multi 已成立：没有题号的段不入卡片（否则会多出一张 no='' 的空卡，
    // wxml 里它没有「第N题」标题却占一个卡片位置）。这种「权威说多题、答案却没分段」
    // 的情况由下面 unassignedAnswer 兜底，内容不会丢。
    if (!s.no) return;
    seen[s.no] = true;
    blocks.push({
      no: s.no,
      answer: s.text,
      explain: expByNo[s.no || '_'] || '',
      steps: stepsByNo[s.no] || []
    });
  });
  // 只有 explain 分出来的题（answer 漏了那题）也要出卡片，否则那题会「消失」
  expSegs.forEach((s) => {
    if (s.no && !seen[s.no]) blocks.push({ no: s.no, answer: '', explain: s.text, steps: stepsByNo[s.no] || [] });
  });
  blocks.sort((a, b) => (parseInt(a.no, 10) || 0) - (parseInt(b.no, 10) || 0));
  // 带题号但**没有任何题块认领**的步骤（如步骤写了「第7题：」而答案只有 3 道）：
  // 并入 commonSteps 一起在题卡后渲染，别让内容凭空消失。
  // 注意必须放在 blocks 排序**之后**：判断「有没有题块认领」依赖 blocks 已定型。
  Object.keys(stepsByNo).forEach((k) => {
    if (!blocks.some(b => String(b.no) === String(k))) {
      stepsByNo[k].forEach(s => commonSteps.push(s));
    }
  });

  // 兜底：权威说多题（或 answer 分了段），但 answer 与 explain 都没能建出任何题卡
  // （例如 answer='甲' 无题号、explain 也没有题号）→ 用单块整段展示，
  // 绝不能让内容因为「判定为多题」而整体消失。徽章仍按权威题数显示。
  if (!blocks.length) {
    const single = singleBlock(answer, explain, []);
    return { blocks: single.blocks, count: authoritative > 0 ? authoritative : 0, commonSteps, commonStepsHtml: stepsToHtml(commonSteps) };
  }

  // 徽章计数：有权威题数时取「权威值」与「实际块数」的较大值——answer 没分段（块数 1）
  // 时也能如实告诉学生这图有几道题；没有权威值时（老数据）沿用原来的块数口径，不改变既有行为。
  const badgeCount = authoritative > 0 ? Math.max(blocks.length, authoritative) : blocks.length;
  return {
    blocks: blocksWithHtml(blocks),
    count: badgeCount,
    // 未分题的步骤（模型没写题号）→ 调用方在题卡之后单独渲染一次，内容不丢也不重复
    commonSteps,
    commonStepsHtml: stepsToHtml(commonSteps)
  };
}

module.exports = { blocksWithHtml, stepsToHtml, planToHtml, buildAiBlocks };
