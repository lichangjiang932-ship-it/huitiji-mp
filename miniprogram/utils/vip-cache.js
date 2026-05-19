// utils/vip-cache.js · vipOrder.status 5 分钟缓存，避免每页 onShow 都打云
const C = require('./cloud.js');

const KEY = '__vip_status_cache';
const TTL = 5 * 60 * 1000;

function readCache() {
  const c = wx.getStorageSync(KEY);
  if (c && c.at && Date.now() - c.at < TTL) return c;
  return null;
}

// 立即返回 storage 里的 user.vip（不等云），同时后台 sync。
// onSynced(user) 在云返回后回调，可用于二次 setData
function getVipQuick(onSynced) {
  const user = wx.getStorageSync('user') || {};
  const cached = readCache();
  if (cached) {
    // 用最新缓存覆盖 user.vip / vipExpireAt
    user.vip = !!cached.vip;
    if (cached.expireAt) user.vipExpireAt = cached.expireAt;
    return user;
  }
  // 后台拉云端，不阻塞调用方
  (async () => {
    try {
      await C.ready();
      const r = await C.call('vipOrder', { op: 'status' });
      if (r && r.ok) {
        const u = wx.getStorageSync('user') || {};
        u.vip = !!r.vip;
        if (r.expireAt) u.vipExpireAt = r.expireAt;
        wx.setStorageSync('user', u);
        wx.setStorage({
          key: KEY,
          data: { at: Date.now(), vip: r.vip, expireAt: r.expireAt || 0 }
        });
        if (typeof onSynced === 'function') onSynced(u);
      }
    } catch (e) { /* 离线不阻塞 */ }
  })();
  return user;
}

function clearVipCache() {
  try { wx.removeStorageSync(KEY); } catch (e) {}
}

module.exports = { getVipQuick, clearVipCache };
