// pages/preview/helpers/grade-text.js
// preview 页年级 / 学期文本展示 + 解析的纯函数。
// 4.2 fallback 拆分：从 preview.js initPickerDefaults / onPicked 抽离。

// "七年级 上学期" / "大二" / "不限年级" → { grade, term }
// 不限年级 / 全部 视为空
function parseGradeFreeText(g) {
  if (!g || g === '不限年级' || g === '全部') return { grade: '', term: '' };
  const parts = String(g).replace(/\s+/g, ' ').trim().split(' ');
  return { grade: parts[0] || '', term: parts[1] || '' };
}

// 组卷书名拼接
function defaultBookName(subject, gradeStr) {
  return `${subject || ''}${gradeStr || ''}错题试卷`;
}

// 跨页错题标题：'三角函数' + 3/5 → '三角函数(3/5)'
function pagedTitle(sharedLabel, idx, total) {
  if (!sharedLabel) return '';
  if (total <= 1) return sharedLabel;
  return `${sharedLabel}(${idx + 1}/${total})`;
}

module.exports = { parseGradeFreeText, defaultBookName, pagedTitle };
