/**
 * 错题导出/备份：把错题数组转成可读文本，供"导出"复制到剪贴板。
 * 纯函数（不依赖 wx），便于单测。换手机时云端按 openid 自动同步，
 * 此处再提供一份手动文本备份，双保险防丢。
 */
const Mastery = require('./mastery.js');
const { ERROR_TYPES } = require('./knowledge-data.js');

// 错因 id（concept/careless…）→ 中文名；老数据若已是中文则原样返回
const ERROR_NAME = {};
ERROR_TYPES.forEach(t => { ERROR_NAME[t.id] = t.name; });
function errorName(v) {
  if (!v) return '';
  return ERROR_NAME[v] || v;
}

function fmtDate(v) {
  if (!v) return '';
  const d = new Date(v);
  if (isNaN(d.getTime())) return '';
  const p = n => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

/**
 * @param {Array} wrongs 错题数组
 * @returns {string} 可读备份文本
 */
function buildText(wrongs) {
  const list = Array.isArray(wrongs) ? wrongs : [];
  const head = `汇题辑错题备份 · 共 ${list.length} 道 · 导出于 ${fmtDate(Date.now())}`;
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
