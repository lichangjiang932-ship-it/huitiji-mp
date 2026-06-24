// utils/access.js · 全功能 VIP / 3 天试用访问闸门（前端 UX 层）
// 云端 _shared/vip-gate 是硬闸（绕过前端也会被云函数拦 vip_required）；
// 这里只负责更好的体验：在功能入口提前拦截 + 引导开通，避免用户做到一半才报错。
const VipCache = require('./vip-cache.js');
const R = require('./routes.js');

// 试用剩余整天数（向上取整：还剩 1 小时也显示「1 天」）；非试用态返回 0
function trialDaysLeft(access) {
  const a = access || VipCache.getAccessQuick();
  if (!a.trialActive || !a.trialEndAt) return 0;
  return Math.max(0, Math.ceil((a.trialEndAt - Date.now()) / 86400000));
}

// 当前访问态（同步、读缓存）。{ vip, trialActive, trialEndAt, allowed, fresh }
function getAccess(onSynced) {
  return VipCache.getAccessQuick(onSynced);
}

// 登录闸门：本 App 的「登录」= 在「我的」页设好头像+昵称（user.loggedIn=true）。
// 微信静默 openid 始终有，但多设备同步与会员归属都以登录态为准，故功能入口先要求登录。
// 放行返回 true；未登录 → 弹窗引导去「我的」页登录，返回 false。
function ensureLoggedIn() {
  // storage 读异常也按未登录处理（绝不抛错——闸门在 tap 回调里同步执行，抛出会变成未捕获异常）。
  let user = {};
  try { user = wx.getStorageSync('user') || {}; } catch (e) { user = {}; }
  if (user.loggedIn) return true;
  wx.showModal({
    title: '请先登录',
    content: '请完成登录才能使用录题、AI 讲题、组卷等相关功能，登录后还可在多设备间同步。',
    confirmText: '去登录',
    cancelText: '再想想',
    success(res) {
      // profile 是 tabBar 页 → switchTab；该页 user.loggedIn=false 时展示登录卡片。
      // 带 fail 兜底：switchTab 在极端情况下失败也不能让闸门静默卡住。
      if (res.confirm) wx.switchTab({ url: '/pages/profile/profile', fail() {} });
    }
  });
  return false;
}

// 功能入口闸门：先要求登录，再判会员/试用。任一不过返回 false（已弹对应引导）。
// 用法：if (!Access.ensureAccess()) return;
function ensureAccess() {
  if (!ensureLoggedIn()) return false;
  const a = VipCache.getAccessQuick();
  if (a.allowed) return true;
  wx.showModal({
    title: '免费试用已结束',
    content: '3 天全功能试用已到期，开通会员后可继续使用全部功能；已保存的错题仍可随时查看、复习和导出文本备份。',
    confirmText: '去开通',
    cancelText: '再想想',
    success(res) {
      if (res.confirm) wx.navigateTo({ url: R.vip() });
    }
  });
  return false;
}

module.exports = { getAccess, ensureAccess, ensureLoggedIn, trialDaysLeft };
