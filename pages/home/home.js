const app = getApp();
Page({
  data: {
    drawerVisible: false,
    user: {},
    wrongCount: 0,
    books: [] // 错题本列表
  },
  onShow() {
    const user = wx.getStorageSync('user') || {};
    const list = wx.getStorageSync('wrongList') || [];
    const books = wx.getStorageSync('books') || [
      { id: 'all', name: '全科错题本', cover: 'beige' }
    ];
    this.setData({ user, wrongCount: list.length, books });
  },
  goShoot(e) {
    const mode = e.currentTarget.dataset.mode || 'wrong'; // wrong | erase | compose
    wx.navigateTo({ url: '/pages/shoot/shoot?mode=' + mode });
  },
  goWrong() { wx.switchTab({ url: '/pages/wrong/wrong' }); },
  goVip() { wx.navigateTo({ url: '/pages/vip/vip' }); },
  goNewBook() { wx.navigateTo({ url: '/pages/newbook/newbook' }); },
  goCompose() { wx.showToast({ title: 'A 档暂未实现', icon: 'none' }); },
  goHint() { wx.showToast({ title: '布抄能做什么 - A 档占位', icon: 'none' }); },
  openDrawer() { this.setData({ drawerVisible: true }); },
  closeDrawer() { this.setData({ drawerVisible: false }); }
});
