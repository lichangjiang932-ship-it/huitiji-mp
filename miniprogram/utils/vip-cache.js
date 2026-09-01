// utils/vip-cache.js · vipOrder.status 5 分钟缓存，避免每页 onShow 都打云
// 2026-06-12 起缓存还承载「访问态」：allowed = VIP 有效 || 3 天试用期内（云端单口径下发）
const C = require('./cloud.js');
const Log = require('../utils/log.js');

const KEY = '__vip_status_cache';
const TTL = 5 * 60 * 1000;

function readCache() {
  const c = wx.getStorageSync(KEY);
  if (c && c.at && Date.now() - c.at < TTL) return c;
  return null;
}

function writeCache(r) {
  wx.setStorage({
    key: KEY,
    data: {
      at: Date.now(),
      vip: !!r.vip,
      expireAt: r.expireAt || 0,
      trialActive: !!r.trialActive,
      trialEndAt: r.trialEndAt || 0,
      allowed: r.allowed !== false
    }
  });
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
        writeCache(r);
        if (typeof onSynced === 'function') onSynced(u);
      }
    } catch (e) { /* 离线不阻塞 */ }
  })();
  return user;
}

// 访问态（同步返回缓存值，过期后台刷新；缓存全无时按放行处理——云端是硬闸，
// 前端宁可放过让云端拦，也不能把刚装 App 的新用户误锁在外）。
// onSynced(access) 云返回后回调。
function getAccessQuick(onSynced) {
  const cached = readCache();
  if (cached && cached.allowed !== undefined) {
    return {
      vip: !!cached.vip,
      trialActive: !!cached.trialActive,
      trialEndAt: cached.trialEndAt || 0,
      allowed: cached.allowed !== false,
      fresh: true
    };
  }
  (async () => {
    try {
      await C.ready();
      const r = await C.call('vipOrder', { op: 'status' });
      if (r && r.ok) {
        writeCache(r);
        if (typeof onSynced === 'function') {
          onSynced({
            vip: !!r.vip,
            trialActive: !!r.trialActive,
            trialEndAt: r.trialEndAt || 0,
            allowed: r.allowed !== false,
            fresh: true
          });
        }
      }
    } catch (e) { /* 离线不阻塞 */ }
  })();
  return { vip: false, trialActive: false, trialEndAt: 0, allowed: true, fresh: false };
}

// quickstart 返回的 access 直接灌入缓存（省一次 status 调用，app 启动即有访问态）
function primeFromQuickstart(access) {
  if (!access) return;
  writeCache({
    vip: access.vip,
    expireAt: access.vipExpireAt || 0,
    trialActive: access.trialActive,
    trialEndAt: access.trialEndAt || 0,
    allowed: access.allowed
  });
}

function clearVipCache() {
  try { wx.removeStorageSync(KEY); } catch (e) { Log.warn('[vip-cache] clearVipCache 失败', e); }
}

module.exports = { getVipQuick, getAccessQuick, primeFromQuickstart, clearVipCache };
