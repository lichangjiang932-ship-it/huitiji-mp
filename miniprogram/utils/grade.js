// 年级字段统一规范化
// "高三 下学期" / "高三下学期" / "高三下" → "高三下"
// "大二 上学期" / "考研 下学期" → "大二" / "考研"（无学期语义）
// "" / "不限年级" → ""
const NO_TERM_GRADES = new Set([
  '大一', '大二', '大三', '大四',
  '考研', '考公务员', '考教师证', '司法考试', '注册会计师', '其他', '其他年级'
]);

// 历史/异术语别名（初中三年统一到「七/八/九年级」，与教育部口径一致）
const GRADE_ALIAS = {
  '初一': '七年级', '初二': '八年级', '初三': '九年级'
};

function normalizeGrade(g) {
  if (!g) return '';
  let s = String(g).replace(/\s+/g, '');
  if (!s || s === '不限年级' || s === '全部' || s === '年级') return '';
  s = s.replace(/上学期/g, '上').replace(/下学期/g, '下');
  // 别名替换：'初一上' → '七年级上'
  for (const k of Object.keys(GRADE_ALIAS)) {
    if (s.startsWith(k)) { s = GRADE_ALIAS[k] + s.slice(k.length); break; }
  }
  return s;
}

// 取 stem（去掉上下学期标记）
// "高三下" → "高三"
function gradeStem(g) {
  const s = normalizeGrade(g);
  return s.replace(/[上下]$/, '');
}

function termFromGrade(g) {
  const s = normalizeGrade(g);
  if (s.endsWith('上')) return '上学期';
  if (s.endsWith('下')) return '下学期';
  return '';
}

// 统一生成后端字段：grade 用于过滤，gradeBase 用于年级聚合，term 用于展示/归档。
function normalizeGradeMeta(grade, term) {
  const combined = normalizeGrade(`${grade || ''}${term || ''}`);
  const base = gradeStem(combined);
  if (!combined || NO_TERM_GRADES.has(base)) {
    return { grade: base || '', gradeBase: base || '', term: '' };
  }
  return {
    grade: combined,
    gradeBase: base,
    term: termFromGrade(combined)
  };
}

module.exports = { normalizeGrade, gradeStem, termFromGrade, normalizeGradeMeta, NO_TERM_GRADES };
