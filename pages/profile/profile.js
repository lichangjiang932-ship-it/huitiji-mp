Page({
  data: {
    shareVisible: false,
    serviceVisible: false,
    user: {},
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
  onShow() { this.setData({ user: wx.getStorageSync('user') || {} }); },
  editProfile() { wx.navigateTo({ url: '/pages/profile-edit/profile-edit' }); },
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
    wx.showToast({ title: '该模块开发中', icon: 'none' });
  },
  closeShare() { this.setData({ shareVisible: false }); },
  closeService() { this.setData({ serviceVisible: false }); }
});
