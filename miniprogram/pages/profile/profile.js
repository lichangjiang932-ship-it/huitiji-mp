const Auth = require('../../utils/auth.js');
const C = require('../../utils/cloud.js');

Page({
  data: {
    shareVisible: false,
    serviceVisible: false,
    user: {},
    loginFormVisible: false,
    tempAvatar: '',
    tempNickname: '',
    menu: [
      { key: 'method',   label: '查看专属复习方法' },
      { key: 'service',  label: '联系客服' },
      { key: 'share',    label: '分享布抄给朋友' },
      { key: 'report',   label: '投诉举报' },
      { key: 'settings', label: '设置' },
      { key: 'tutorial', label: '使用教程' },
      { key: 'faq',      label: '常见问题' }
    ]
  },
  async onShow() {
    let user = wx.getStorageSync('user') || {};
    // 同步云端 VIP 状态（防止本地篡改）
    try {
      await C.ready();
      const r = await C.call('vipOrder', { op: 'status' });
      if (r && r.ok) {
        user.vip = r.vip;
        if (r.expireAt) user.vipExpireAt = r.expireAt;
        wx.setStorageSync('user', user);
      }
    } catch (e) { /* 离线时不阻塞 */ }
    this.setData({ user });
  },
  // 一键登录:静默 wx.login 拿 openid，再切换到登录表单(内联,非弹窗)
  async quickLogin() {
    wx.showLoading({ title: '登录中', mask: true });
    try { await Auth.wxLogin(); } catch (e) { /* 不阻塞 */ }
    wx.hideLoading();
    this.setData({ loginFormVisible: true, tempAvatar: '', tempNickname: '' });
  },
  // 头像选择回调(微信原生选择器默认展示用户微信头像)
  onChooseAvatar(e) {
    const avatarUrl = (e && e.detail && e.detail.avatarUrl) || '';
    if (avatarUrl) this.setData({ tempAvatar: avatarUrl });
  },
  onNickname(e) {
    this.setData({ tempNickname: (e.detail && e.detail.value) || '' });
  },
  cancelLogin() {
    this.setData({ loginFormVisible: false, tempAvatar: '', tempNickname: '' });
  },
  finishLogin() {
    const u = wx.getStorageSync('user') || {};
    const app = getApp();
    let oid = (app && app.globalData && app.globalData.openid) || u.openid || '';
    // 未开云或 wx.login 失败时，生一个本地伪 oid，保证登录不被卡死
    if (!oid) {
      oid = 'local_' + Date.now().toString(36) + Math.random().toString(36).slice(2,6);
      if (app && app.globalData) app.globalData.openid = oid;
    }
    const merged = Object.assign({}, u, {
      loggedIn: true,
      avatar: this.data.tempAvatar || u.avatar || '',
      nickname: this.data.tempNickname || u.nickname || '微信用户',
      openid: oid,
      id: oid ? oid.slice(-6) : (u.id || '131680'),
      region: u.region || '中国',
      bindWechat: true
    });
    wx.setStorageSync('user', merged);
    this.setData({
      user: merged,
      loginFormVisible: false,
      tempAvatar: '',
      tempNickname: ''
    });
    wx.showToast({ title: '登录成功', icon: 'success' });
  },
  editProfile() {
    if (!this.data.user.loggedIn) return;
    wx.navigateTo({ url: '/pages/profile-edit/profile-edit' });
  },
  goVip() { wx.navigateTo({ url: '/pages/vip/vip' }); },
  tapMenu(e) {
    const k = e.currentTarget.dataset.k;
    if (k === 'settings') { wx.navigateTo({ url: '/pages/settings/settings' }); return; }
    if (k === 'share')    { this.setData({ shareVisible: true }); return; }
    if (k === 'service')  { this.setData({ serviceVisible: true }); return; }
    if (k === 'report')   { wx.navigateTo({ url: '/pages/report/report' }); return; }
    if (k === 'tutorial') { wx.navigateTo({ url: '/pages/tutorial/tutorial' }); return; }
    if (k === 'faq')      { wx.navigateTo({ url: '/pages/faq/faq' }); return; }
    if (k === 'method')   { wx.navigateTo({ url: '/pages/hint/hint' }); return; }
  },
  closeShare() { this.setData({ shareVisible: false }); },
  closeService() { this.setData({ serviceVisible: false }); }
});
