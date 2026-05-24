// grade.js: 年级归一化工具（云函数共享版本）
//
// 微信云开发不支持跨云函数 require，本文件需通过 scripts/sync-common.sh
// 复制到各云函数的 _shared/ 目录使用。
//
// 历史背景：以前每个云函数内嵌一份 normalizeGrade，几次迭代后出现版本漂移
// （NO_TERM_GRADES 在 addWrong/bookOps 有，listMine/searchWrongs/migrateGrade 没有）。
// 现在以此文件为单一来源。

const GRADE_ALIAS = { '初一': '七年级', '初二': '八年级', '初三': '九年级' };

const NO_TERM_GRADES = new Set([
  '大一', '大二', '大三', '大四',
  '考研', '考公务员', '考教师证', '司法考试', '注册会计师', '其他', '其他年级'
]);

function normalizeGrade(g) {
  if (!g) return '';
  let s = String(g).replace(/\s+/g, '');
  if (!s || s === '不限年级' || s === '全部' || s === '年级') return '';
  s = s.replace(/上学期/g, '上').replace(/下学期/g, '下');
  for (const k of Object.keys(GRADE_ALIAS)) {
    if (s.startsWith(k)) { s = GRADE_ALIAS[k] + s.slice(k.length); break; }
  }
  return s;
}

function gradeStem(g) {
  return normalizeGrade(g).replace(/[上下]$/, '');
}

function termFromGrade(g) {
  const s = normalizeGrade(g);
  if (s.endsWith('上')) return '上学期';
  if (s.endsWith('下')) return '下学期';
  return '';
}

function normalizeGradeMeta(grade, term) {
  const combined = normalizeGrade(`${grade || ''}${term || ''}`);
  const base = gradeStem(combined);
  if (!combined || NO_TERM_GRADES.has(base)) {
    return { grade: base || '', gradeBase: base || '', term: '' };
  }
  return { grade: combined, gradeBase: base, term: termFromGrade(combined) };
}

module.exports = {
  GRADE_ALIAS,
  NO_TERM_GRADES,
  normalizeGrade,
  gradeStem,
  termFromGrade,
  normalizeGradeMeta
};
