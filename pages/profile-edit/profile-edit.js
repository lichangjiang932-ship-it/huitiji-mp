Page({
  data: { user: {}, edit: {} },
  onLoad() {
    const u = wx.getStorageSync('user') || {};
    this.setData({ user: u, edit: { ...u } });
  },
  back() { wx.navigateBack(); },
  pickAvatar() {
    wx.chooseMedia({
      count: 1, mediaType: ['image'], sourceType: ['album','camera'],
      success: r => this.setData({ 'edit.avatar': r.tempFiles[0].tempFilePath })
    });
  },
  onName(e) { this.setData({ 'edit.nickname': e.detail.value }); },
  onRegion(e) { this.setData({ 'edit.region': e.detail.value }); },
  pickGender() {
    wx.showActionSheet({
      itemList: ['男','女','保密'],
      success: r => this.setData({ 'edit.gender': ['男','女','保密'][r.tapIndex] })
    });
  },
  save() {
    wx.setStorageSync('user', this.data.edit);
    wx.showToast({ title: '已保存' });
    setTimeout(() => wx.navigateBack(), 500);
  }
});
