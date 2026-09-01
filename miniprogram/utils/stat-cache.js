// utils/stat-cache.js · 统计页共享的错题明细 TTL 缓存
//
// review-plan / analysis / method 三个统计页都会全量拉 1000 条错题明细
// （getAll 并发分页 ≈ 50 次请求）只做「只读统计」。同一会话 30s 内重复进入页面
// （切 tab / 子页返回触发的 onShow / onLoad）直接复用上次结果，避免重复 50 次请求。
// 口径与 home.js HOME_SYNC_TTL_MS、wrong.js LC_TTL_MS 一致（30s）。
//
// 字段投影：只取统计所需的元信息字段，投影掉 aiAnswer/aiExplain/aiSteps/ocrText
// 等单条数十 KB 的大文本（1000 条 × 数十 KB 白耗流量与耗时）。

const STATS_FIELDS = {
  _id: true, subject: true, grade: true, gradeBase: true, term: true,
  practiced: true, lastCorrect: true, lastPracticeAt: true,
  errorType: true, difficulty: true, nextReviewAt: true, mastery: true,
  createdAt: true
};

const STATS_TTL_MS = 30 * 1000;
const _cache = { at: 0, data: null };

// 取错题统计明细。force=true 强制刷新（页面显式刷新场景，当前无调用方）。
// 失败 fallback 本地 wrongList（与原三页行为一致：离线降级展示本地副本）。
async function getWrongsStats(C, { force } = {}) {
  if (!force && _cache.data && Date.now() - _cache.at < STATS_TTL_MS) return _cache.data;
  let wrongs = [];
  try {
    wrongs = await C.getAll(
      C.db().collection('wrongs').orderBy('createdAt', 'desc').field(STATS_FIELDS), 1000);
  } catch (e) {
    wrongs = wx.getStorageSync('wrongList') || [];
  }
  _cache.at = Date.now();
  _cache.data = wrongs;
  return wrongs;
}

module.exports = { getWrongsStats, STATS_FIELDS };
