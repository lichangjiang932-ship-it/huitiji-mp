// miniprogram/utils/list-cache.js · D2 列表二级缓存
// 配合 page-perf.shouldSkipRefresh (内存层) 使用:
//   内存层 cache miss 时回 storage 层, storage hit 即可秒渲染骨架, 同时后台 refresh.
//
// storage key 格式: __lc:<scope>:<keyHash>
//   scope: 'wrong' / 'papers' / ...
//   keyHash: 由 makeRefreshKey 的 query 字符串 hash
//
// 单条记录: { at: number, ttlMs: number, payload: any }
// 单 scope 内最多保留 8 个 keyHash, 超出 LRU evict; 总存量约 8*KB 级.

const SCOPE_PREFIX = '__lc:';
const SCOPE_MAX_KEYS = 8;
const DEFAULT_TTL_MS = 30 * 1000;

function k(scope, hash) { return `${SCOPE_PREFIX}${scope}:${hash}`; }
function indexKey(scope) { return `${SCOPE_PREFIX}${scope}:__idx`; }

function loadIndex(scope) {
  try { return wx.getStorageSync(indexKey(scope)) || []; } catch (_) { return []; }
}
function saveIndex(scope, list) {
  try { wx.setStorageSync(indexKey(scope), list.slice(-SCOPE_MAX_KEYS)); } catch (_) { /* ignore */ }
}

function get(scope, hash, now = Date.now()) {
  if (!scope || !hash) return null;
  try {
    const rec = wx.getStorageSync(k(scope, hash));
    if (!rec || typeof rec !== 'object') return null;
    if (!rec.at || !rec.ttlMs) return null;
    if (now - rec.at > rec.ttlMs) return null;
    return rec.payload;
  } catch (_) { return null; }
}

function set(scope, hash, payload, ttlMs = DEFAULT_TTL_MS) {
  if (!scope || !hash) return;
  try {
    wx.setStorageSync(k(scope, hash), { at: Date.now(), ttlMs, payload });
    const idx = loadIndex(scope);
    const i = idx.indexOf(hash);
    if (i >= 0) idx.splice(i, 1);
    idx.push(hash);
    // 超出上限 evict 最旧
    while (idx.length > SCOPE_MAX_KEYS) {
      const old = idx.shift();
      try { wx.removeStorageSync(k(scope, old)); } catch (_) { /* ignore */ }
    }
    saveIndex(scope, idx);
  } catch (_) { /* quota full 静默 */ }
}

function clear(scope) {
  if (!scope) return;
  const idx = loadIndex(scope);
  idx.forEach(h => { try { wx.removeStorageSync(k(scope, h)); } catch (_) { /* ignore */ } });
  try { wx.removeStorageSync(indexKey(scope)); } catch (_) { /* ignore */ }
}

module.exports = { get, set, clear, _SCOPE_MAX_KEYS: SCOPE_MAX_KEYS, _DEFAULT_TTL_MS: DEFAULT_TTL_MS };
