Page({
  data: {
    bookName: '全科错题本',
    cover: 'beige',
    subjects: ['语文','数学','英语','物理','化学','生物'],
    activeSub: '语文',
    list: []
  },
  onLoad(q) {
    if (q && q.name) this.setData({ bookName: decodeURIComponent(q.name) });
    if (q && q.cover) this.setData({ cover: q.cover });
  },
  onShow() {
    this.setData({ list: wx.getStorageSync('wrongList') || [] });
  },
  back() { wx.navigateBack(); },
  pickSub(e) { this.setData({ activeSub: e.currentTarget.dataset.s }); },
  goShoot() { wx.navigateTo({ url: '/pages/shoot/shoot?mode=wrong' }); },
  share() { wx.showShareMenu(); wx.showToast({ title: '右上角分享', icon: 'none' }); }
});
