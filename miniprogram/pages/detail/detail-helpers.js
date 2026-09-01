// detail-helpers.js: detail 页纯函数 helpers
//
// 从 detail.js 提取的展示层逻辑：公式论文化（html 转换）、AI 答案分块。
// 这些函数不依赖 page 实例（无 this.setData / this.data），纯输入→输出。
// 提取目的：减小 detail.js 体积（948→~910 行），便于独立测试。

const FM = require('../../utils/format-math.js');
const MR = require('../../utils/math-render.js');

// FM.format 清洗后的纯文本再过 math-render，上下标转 rich-text（z^(-1)→z⁻¹、b0→b₀）。
// 云端/DB 仍存纯文本；以下 html 字段只供 <rich-text> 渲染。
function blocksWithHtml(blocks) {
  return (blocks || []).map(b => ({
    ...b,
    answerHtml: MR.toRichText(b.answer),
    explainHtml: MR.toRichText(b.explain)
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

// 把 AI 答案/讲解按题号配对成分块结构，供 wxml 逐题渲染。
// 单题（最常见）→ 一段 no 为空，等价旧的整段展示，行为不回归。
// 是否多题【只看 answer 是否拆出 ≥2 道】（见 detail.js 原注释）。
function buildAiBlocks(answer, explain, count) {
  const ansSegs = FM.splitQuestions(answer || '');
  const expSegs = FM.splitQuestions(explain || '');
  const authoritative = Number(count) || 0;
  const multi = authoritative >= 1 ? authoritative > 1 : ansSegs.length > 1;
  if (!multi) {
    return {
      blocks: blocksWithHtml((answer || explain)
        ? [{ no: '', answer: (answer || '').trim(), explain: (explain || '').trim() }]
        : []),
      count: 0,
    };
  }
  const expByNo = {};
  expSegs.forEach(s => { expByNo[s.no || '_'] = s.text; });
  const seen = {};
  const blocks = ansSegs.map(s => {
    seen[s.no] = true;
    return { no: s.no, answer: s.text, explain: expByNo[s.no] || '' };
  });
  expSegs.forEach(s => {
    if (s.no && !seen[s.no]) blocks.push({ no: s.no, answer: '', explain: s.text });
  });
  blocks.sort((a, b) => (parseInt(a.no, 10) || 0) - (parseInt(b.no, 10) || 0));
  return { blocks: blocksWithHtml(blocks), count: blocks.length };
}

module.exports = { blocksWithHtml, stepsToHtml, planToHtml, buildAiBlocks };
