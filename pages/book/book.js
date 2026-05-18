const C = require('../../utils/cloud.js');

Page({
  data: {
    bookId: '',
    bookName: '全科错题本',
    cover: 'beige',
    subjects: ['语文','数学','英语','物理','化学','生物'],
    activeSub: '语文',
    list: [],
    loading: true
  },
  onLoad(q) {
    if (q && q.id) this.setData({ bookId: q.id });
    if (q && q.name) this.setData({ bookName: decodeURIComponent(q.name) });
    if (q && q.cover) this.setData({ cover: q.cover });
  },
  async onShow() {
    this.setData({ loading: true });
    await C.ready();
    try {
      let query = C.db().collection('wrongs');
      if (this.data.bookId && this.data.bookId !== 'all') {
        query = query.where({ bookId: this.data.bookId });
      }
      const r = await query.orderBy('createdAt', 'desc').limit(50).get();
      this.setData({ list: r.data, loading: false });
    } catch (e) {
      this.setData({ list: wx.getStorageSync('wrongList') || [], loading: false });
    }
  },
  back() { wx.navigateBack(); },
  pickSub(e) { this.setData({ activeSub: e.currentTarget.dataset.s }); },
  openItem(e) {
    const id = e.currentTarget.dataset.id;
    wx.navigateTo({ url: '/pages/detail/detail?id=' + id });
  },
  goShoot() { wx.navigateTo({ url: '/pages/shoot/shoot?mode=wrong&bookId=' + this.data.bookId }); },
  share() { wx.showShareMenu(); wx.showToast({ title: '右上角分享', icon: 'none' }); }
});
