/**
 * 错题导出/备份：把错题数组转成可读文本，供“导出”复制到剪贴板。
 * 仅设置分包使用，放在分包内避免增加主包未使用 JS。
 */
const Mastery = require('../../utils/mastery.js');
const { errorNameOf } = require('../../utils/knowledge-data.js');

function errorName(v) {
  return errorNameOf(v);
}

function fmtDate(v) {
  if (!v) return '';
  const d = new Date(v);
  if (isNaN(d.getTime())) return '';
  const p = n => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

function buildText(wrongs) {
  const list = Array.isArray(wrongs) ? wrongs : [];
  const head = `错题匠错题备份 · 共 ${list.length} 道 · 导出于 ${fmtDate(Date.now())}`;
  const blocks = list.map((w, i) => {
    const subject = (w && w.subject) || '未分类';
    const title = ((w && w.title) || '').trim() || '(无标题)';
    const parts = [`${i + 1}. [${subject}] ${title}`];
    if (w && w.aiAnswer) parts.push(`   答案：${w.aiAnswer}`);
    if (w && w.errorType) parts.push(`   错因：${errorName(w.errorType)}`);
    parts.push(`   熟练度：${Mastery.labelOf(w || {})}`);
    if (w && Array.isArray(w.knowledgePoints) && w.knowledgePoints.length) {
      parts.push(`   知识点：${w.knowledgePoints.join('、')}`);
    }
    const created = fmtDate(w && w.createdAt);
    if (created) parts.push(`   录入：${created}`);
    return parts.join('\n');
  });
  return [head, '————————————', ...blocks].join('\n\n');
}

module.exports = { buildText, fmtDate, errorName };
