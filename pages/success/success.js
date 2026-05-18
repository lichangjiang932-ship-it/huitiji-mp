Page({
  data: { count: 1 },
  onLoad(q) { if (q && q.count) this.setData({ count: parseInt(q.count) || 1 }); },
  goHome() { wx.switchTab({ url: '/pages/wrong/wrong' }); },
  goPrint() { wx.showToast({ title: 'B 档暂未实现打印', icon: 'none' }); },
  goShoot() { wx.redirectTo({ url: '/pages/shoot/shoot?mode=wrong' }); },
  back() { wx.navigateBack(); }
});
