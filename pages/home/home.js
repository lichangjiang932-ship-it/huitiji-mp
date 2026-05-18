const app = getApp();
const C = require('../../utils/cloud.js');

Page({
  data: {
    user: {},
    wrongCount: 0,
    books: [],
    drawerVisible: false,
    privacyVisible: false,
    papers: [],
    unreadCount: 0
  },
  onLoad() {
    if (!wx.getStorageSync('onboardingDone')) {
      wx.reLaunch({ url: '/pages/onboarding/onboarding' });
      return;
    }
    const ag = wx.getStorageSync('privacyAgreed');
    if (!ag || !ag.v) this.setData({ privacyVisible: true });
  },
  onPrivacyAgreed() {
    this.setData({ privacyVisible: false });
  },
  async onShow() {
    const user = wx.getStorageSync('user') || {};
    const msgs = wx.getStorageSync('messages') || [];
    const unread = msgs.filter(m => !m.read).length;
    this.setData({ user, unreadCount: unread });
    await C.ready();
    try {
      const [bRes, cnt] = await Promise.all([
        C.db().collection('books').orderBy('createdAt', 'desc').get(),
        C.db().collection('wrongs').count()
      ]);
      const books = bRes.data.length ? bRes.data : [{ _id: 'all', name: '全科错题本', cover: 'beige' }];
      this.setData({ books, wrongCount: cnt.total || 0 });
    } catch (e) {
      // 集合不存在 / 未开通云开发 → 回退本地
      const books = wx.getStorageSync('books') || [{ _id: 'all', name: '全科错题本', cover: 'beige' }];
      this.setData({ books, wrongCount: (wx.getStorageSync('wrongList') || []).length });
    }
    // 拉组卷记录
    try {
      const p = await C.db().collection('papers').orderBy('createdAt','desc').limit(5).get();
      this.setData({ papers: this._decoratePapers(p.data) });
    } catch (e) {
      const list = (wx.getStorageSync('paperList') || []).slice(0, 5);
      this.setData({ papers: this._decoratePapers(list) });
    }
  },
  _decoratePapers(list) {
    return (list || []).map(it => {
      const id = String(it._id || it.id || '');
      const displayTitle = it.title || ('练习卷 #' + id.slice(-4));
      return Object.assign({}, it, { displayTitle });
    });
  },
  openPaper(e) {
    const id = e.currentTarget.dataset.id;
    wx.navigateTo({ url: '/pages/detail/detail?id=' + id });
  },
  goShoot(e) {
    const mode = e.currentTarget.dataset.mode || 'wrong';
    wx.navigateTo({ url: '/pages/shoot/shoot?mode=' + mode });
  },
  goWrong() { wx.navigateTo({ url: '/pages/wrong/wrong' }); },
  goVip() {
    const u = wx.getStorageSync('user') || {};
    if (u.vip) { wx.navigateTo({ url: '/pages/vip-privilege/vip-privilege' }); return; }
    wx.navigateTo({ url: '/pages/vip/vip' });
  },
  goNewBook() { wx.navigateTo({ url: '/pages/newbook/newbook' }); },
  goCompose() { wx.navigateTo({ url: '/pages/wrong/wrong?compose=1' }); },
  goHint() { wx.navigateTo({ url: '/pages/hint/hint' }); },
  goScan() { wx.navigateTo({ url: '/pages/scan/scan' }); },
  goErase() { wx.navigateTo({ url: '/pages/erase/erase' }); },
  goSearch() { wx.navigateTo({ url: '/pages/search/search' }); },
  goMessages() { wx.navigateTo({ url: '/pages/messages/messages' }); },
  openDrawer() { this.setData({ drawerVisible: true }); },
  closeDrawer() { this.setData({ drawerVisible: false }); }
});
