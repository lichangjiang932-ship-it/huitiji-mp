// utils/book-name.js · 错题本书名显示美化（book 页 + home 卡片共用）
// "数学高二上错题试卷" → "数学 · 高二上"：
//   识别科目前缀 → 去掉"错题试卷/本"后缀 → 科目与年级间用 · 分隔，避免挤在一起。
// 非科目开头的自定义名（"全科错题本"/"易错本"）原样返回。
const { SUBJECTS } = require('./constants.js');

// 显示名重映射：库里旧本子名 → 新展示名。改功能叫法但不迁移数据时用。
// 「试题提取」→「快速记录」：历史上建的本子 name 存的是「试题提取」，
// 这里只改展示，旧本子自动显示新名，无需动数据库（bookOps 三元去重仍按库里旧 name 命中，不会新建重复本）。
const DISPLAY_ALIAS = { '试题提取': '快速记录' };

function prettyBookName(name) {
  if (!name) return name;
  if (DISPLAY_ALIAS[name]) return DISPLAY_ALIAS[name];
  const sub = SUBJECTS.find(s => name.startsWith(s));
  if (!sub) return name;
  const rest = name.slice(sub.length).replace(/错题(试卷|本)$/, '');
  return rest ? `${sub} · ${rest}` : `${sub}错题本`;
}

module.exports = { prettyBookName };
