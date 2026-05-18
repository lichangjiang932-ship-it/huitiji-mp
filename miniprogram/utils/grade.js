// 年级字段统一规范化
// "高三 下学期" / "高三下学期" / "高三下" / "高三" → "高三下"
// "考研" → "考研"
// "" / "不限年级" → ""
function normalizeGrade(g) {
  if (!g) return '';
  const s = String(g).replace(/\s+/g, '');
  if (s === '不限年级' || s === '全部' || s === '年级') return '';
  return s.replace('上学期', '上').replace('下学期', '下');
}

// 取 stem（去掉上下学期标记）
// "高三下" → "高三"
function gradeStem(g) {
  const s = normalizeGrade(g);
  return s.replace(/[上下]$/, '');
}

module.exports = { normalizeGrade, gradeStem };
