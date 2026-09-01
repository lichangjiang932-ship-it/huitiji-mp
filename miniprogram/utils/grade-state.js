// utils/grade-state.js
// 全局"当前年级"单一来源。所有展示错题列表/计数的页面都从这里读,
// 任何一处切换年级都会同步到其他页面(下次 onShow 时生效)。
const { normalizeGrade, gradeStem, normalizeGradeMeta, NO_TERM_GRADES } = require('./grade.js');
const Log = require('../utils/log.js');

const STORAGE_KEY = 'current_grade';
const FALLBACK_KEY = 'docs_grade'; // 兼容旧 docs 页之前用的 key
const DEFAULT_GRADE = '不限年级';

const ANY_VALUES = new Set(['', '不限年级', '全部']);

function getGrade() {
  let g = '';
  try { g = wx.getStorageSync(STORAGE_KEY); } catch (e) { Log.warn('[grade-state] getGrade 失败', e); }
  if (!g) {
    try { g = wx.getStorageSync(FALLBACK_KEY); } catch (e) { Log.warn('[grade-state] getGrade 失败', e); }
  }
  return g || DEFAULT_GRADE;
}

function setGrade(g) {
  try {
    wx.setStorageSync(STORAGE_KEY, g);
    wx.setStorageSync(FALLBACK_KEY, g);
  } catch (e) { Log.warn('[grade-state] setGrade 失败', e); }
}

// 把 picker 输出的人类可读年级 ("大二 上学期" / "一年级 下学期")
// 转成 wrongs.grade 在 DB 里的存储格式 ("大二" / "一年级下")。
// 不限年级 → 空字符串,代表不过滤。
function filterKey(grade) {
  if (!grade || ANY_VALUES.has(grade)) return '';
  const norm = normalizeGrade(grade);
  const stem = gradeStem(grade);
  return NO_TERM_GRADES.has(stem) ? stem : norm;
}

// 单条错题的 grade 字段是否匹配过滤键
function matches(wrongGrade, key) {
  if (!key) return true;
  if (!wrongGrade) return false;
  const xKey = normalizeGrade(wrongGrade);
  const xStem = gradeStem(wrongGrade);
  return xKey === key || xStem === key;
}

// 在内存列表上按年级过滤(本地降级 / 内存数据用)
function filterList(list, grade) {
  const g = grade != null ? grade : getGrade();
  const key = filterKey(g);
  if (!key) return list || [];
  return (list || []).filter(x => matches(x.grade, key));
}

// 构造 db.where 条件；优先以 grade 或 gradeBase 任一命中 ——
// 修复不同页面写 grade='一年级'、查 grade='一年级上' 会量 0 的问题
function whereClause(grade) {
  const g = grade != null ? grade : getGrade();
  const key = filterKey(g);
  if (!key) return null;
  try {
    const cmd = (typeof wx !== 'undefined' && wx.cloud) ? wx.cloud.database().command : null;
    if (cmd && cmd.or) {
      return cmd.or([{ grade: key }, { gradeBase: key }]);
    }
  } catch (e) { Log.warn('[grade-state] 同步年级到云端失败', e); }
  return { grade: key };
}

// 给同一年级显示的简短标签:"高三 下学期" → "高三下"
function shortLabel(grade) {
  if (!grade) return '年级';
  if (ANY_VALUES.has(grade)) return '年级';
  return String(grade).replace(/\s/g, '').replace('上学期','上').replace('下学期','下');
}

// 当前用户的有效年级（传给 AI 的 userGrade 参数）。
// 优先级：user.studentGrade（用户显式设的） > 全局当前年级（非"不限年级"时） > fallback（如错题自身的 grade）> 空。
// 抽取前 detail.js / search-camera.js / review-plan.js 各自内联重复此逻辑。
function currentUserGrade(fallback) {
  let u = {};
  try { u = wx.getStorageSync('user') || {}; } catch (e) { Log.warn('[grade-state] currentUserGrade 失败', e); }
  const gradeRaw = getGrade();
  return u.studentGrade
    || (gradeRaw && gradeRaw !== DEFAULT_GRADE ? gradeRaw : '')
    || (fallback || '')
    || '';
}

// papers 集合专用: 混合卷会把 paper.grade='' 但 gradeBases:[...] 存下。
// 所以添加一个 OR 分支让“任意一道题是该年级”的混合卷也能被检出
function wherePapersClause(grade) {
  const g = grade != null ? grade : getGrade();
  const key = filterKey(g);
  if (!key) return null;
  try {
    const cmd = (typeof wx !== 'undefined' && wx.cloud) ? wx.cloud.database().command : null;
    if (cmd && cmd.or) {
      return cmd.or([
        { grade: key },
        { gradeBase: key },
        { gradeBases: key }  // 混合卷：gradeBases 是数组，直接等于某项即包含
      ]);
    }
  } catch (e) { Log.warn('[grade-state] 同步年级到云端失败', e); }
  return { grade: key };
}

module.exports = {
  getGrade, setGrade,
  filterKey, matches, filterList, whereClause, wherePapersClause, normalizeGradeMeta,
  shortLabel, currentUserGrade,
  NO_TERM_GRADES, DEFAULT_GRADE
};
