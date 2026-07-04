// pages/search-solve/search-solve.js
// 「拍照解题」tab 引导页（蓝底 + 大相机按钮）。点按钮 navigateTo 到全屏拍照页 search-camera
// （navigateTo = 无 tabBar；search-camera 用 custom nav = 无系统顶栏，相当于进入独立全屏页）。
const Access = require('../../utils/access.js');
const R = require('../../utils/routes.js');

Page({
  data: {
    // 闸门（未登录/试用过期）：非空即遮罩
    blocked: false,
    blockReason: ''
  },
  onShow() {
    // 每次可见都重算闸门（试用可能到期）：用只读 getAccess 判定，不弹窗（点按钮时才用 ensureAccess 弹）
    let user = {};
    try { user = wx.getStorageSync('user') || {}; } catch (_) { user = {}; }
    const a = Access.getAccess();
    if (a && a.allowed) this.setData({ blocked: false, blockReason: '' });
    else this.setData({ blocked: true, blockReason: user.loggedIn ? 'vip' : 'login' });
  },
  noop() {},
  // 引导页大按钮 → 门禁通过后进全屏拍照页
  enterCamera() {
    if (!Access.ensureAccess()) return;
    wx.navigateTo({ url: '/pages/search-camera/search-camera' });
  },
  // 闸门主按钮：未登录→「我的」登录；试用过期→开通页
  gateAction() {
    if (this.data.blockReason === 'vip') wx.navigateTo({ url: R.vip(), fail: () => {} });
    else wx.switchTab({ url: '/pages/profile/profile', fail: () => {} });
  }
});
