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

// 功能入口闸门：放行返回 true；试用结束且非 VIP → 弹窗引导去开通，返回 false。
// 用法：if (!Access.ensureAccess()) return;
function ensureAccess() {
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

module.exports = { getAccess, ensureAccess, trialDaysLeft };
