// utils/page-perf.js - small helpers for smoother list pages

function stableId(item) {
  if (!item) return '';
  const id = item._id != null ? item._id : item.id;
  return id == null ? '' : String(id);
}

function makeRefreshKey(parts) {
  return Object.keys(parts || {})
    .sort()
    .map(k => `${k}=${parts[k] == null ? '' : parts[k]}`)
    .join('&');
}

function shouldSkipRefresh(state, key, now, ttlMs) {
  if (!state || !state.hasData) return false;
  if (state.key !== key) return false;
  return now - (state.at || 0) < ttlMs;
}

module.exports = { stableId, makeRefreshKey, shouldSkipRefresh };
