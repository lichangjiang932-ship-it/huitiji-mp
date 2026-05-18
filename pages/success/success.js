Page({
  data: { count: 1 },
  onLoad(q) { if (q && q.count) this.setData({ count: parseInt(q.count) || 1 }); },
  goHome() { wx.switchTab({ url: '/pages/wrong/wrong' }); },
  goPrint() { wx.redirectTo({ url: '/pages/print/print?count=' + this.data.count }); },
  goShoot() { wx.redirectTo({ url: '/pages/shoot/shoot?mode=wrong' }); },
  back() { wx.navigateBack(); }
});
