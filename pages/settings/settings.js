const app = getApp();
Page({
  data: {
    user: {},
    cache: '0KB',
    version: ''
  },
  onShow() {
    this.setData({
      user: wx.getStorageSync('user') || {},
      version: 'mp' + app.globalData.version,
      cache: this.calcCache()
    });
  },
  calcCache() {
    try {
      const info = wx.getStorageInfoSync();
      return (info.currentSize || 0) + 'KB';
    } catch (e) { return '0KB'; }
  },
  tap(e) {
    const k = e.currentTarget.dataset.k;
    if (k === 'clear') {
      wx.showModal({
        title: '清除缓存？',
        success: (r) => { if (r.confirm) { wx.clearStorageSync(); app.onLaunch(); this.onShow(); wx.showToast({ title: '已清除' }); } }
      });
      return;
    }
    if (k === 'logout') {
      wx.showModal({
        title: '退出登录？',
        success: (r) => { if (r.confirm) { wx.clearStorageSync(); app.onLaunch(); this.onShow(); wx.showToast({ title: '已退出' }); } }
      });
      return;
    }
    wx.showToast({ title: 'A 档暂未实现', icon: 'none' });
  }
});
