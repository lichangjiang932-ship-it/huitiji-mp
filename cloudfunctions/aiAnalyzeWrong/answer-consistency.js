// aiAnalyzeWrong/answer-consistency.js · 选择题答案自洽
//
// 背景：模型偶尔会让 answer 字段与 explain/steps 推理结论矛盾
//   （如 answer 填「B」，但思路最后一步明写「所以选 D」）。给学生看到自相矛盾的结果很糟。
// 处理：仅在「单选题、answer 本身就是一个选项」的干净场景，以思路里【最后一次明确写出的最终选项】
//   为准回填 answer（思路是模型实际算出的结论，比单独的 answer 字段更可信）。
//   多题 / 解答题 / 识别不到明确结论 → 一律不动，避免误伤。纯函数无云依赖，便于单测。

// 取推理文本里"最后一次明确的最终选项结论"（前面的「排除选项A」等干扰不计，只认结论性措辞）
function lastFinalChoice(text) {
  const re = /(?:所以选|因此选|于是选|故选|应选|应该选|答案应?[是为选]|正确答案[是为选]?|正确选项[是为]?|选择)\s*[（(]?\s*([A-D])/g;
  const s = String(text || '');
  let m;
  let last = '';
  while ((m = re.exec(s)) !== null) last = m[1];
  return last;
}

// 就地修正 parsed.answer。返回 { changed, from, to } 供日志/测试。
function reconcileChoiceAnswer(parsed) {
  if (!parsed || typeof parsed !== 'object') return { changed: false };
  const ans = String(parsed.answer || '').trim();
  if (!ans) return { changed: false };
  // 多题（answer 里出现 ≥2 个「数字.」分段）→ 不处理（逐题对齐太脆，宁可不动）
  if ((ans.match(/\d\s*[.、]/g) || []).length >= 2) return { changed: false };
  // answer 必须本身就是单一选项（恰含一个 A-D 字母），解答题/填空题不碰
  const letters = ans.match(/[A-D]/g) || [];
  if (letters.length !== 1) return { changed: false };

  const reasonText = String(parsed.explain || '') + '\n'
    + (Array.isArray(parsed.steps) ? parsed.steps.join('\n') : '');
  const reason = lastFinalChoice(reasonText);
  if (!reason || reason === letters[0]) return { changed: false };

  // 思路明确选了另一个选项 → answer 对齐思路结论（保留原 answer 的括号/格式，只换字母）
  parsed.answer = ans.replace(/[A-D]/, reason);
  return { changed: true, from: letters[0], to: reason };
}

module.exports = { reconcileChoiceAnswer, lastFinalChoice };
