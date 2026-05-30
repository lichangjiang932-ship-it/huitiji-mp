// utils/book-name.js · 错题本书名显示美化（book 页 + home 卡片共用）
// "数学高二上错题试卷" → "数学 · 高二上"：
//   识别科目前缀 → 去掉"错题试卷/本"后缀 → 科目与年级间用 · 分隔，避免挤在一起。
// 非科目开头的自定义名（"全科错题本"/"易错本"）原样返回。
const { SUBJECTS } = require('./constants.js');

function prettyBookName(name) {
  if (!name) return name;
  const sub = SUBJECTS.find(s => name.startsWith(s));
  if (!sub) return name;
  const rest = name.slice(sub.length).replace(/错题(试卷|本)$/, '');
  return rest ? `${sub} · ${rest}` : `${sub}错题本`;
}

module.exports = { prettyBookName };
