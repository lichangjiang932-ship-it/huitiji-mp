const C = require('../../utils/cloud.js');
const Auth = require('../../utils/auth.js');

Page({
  data: { user: {}, edit: {}, saving: false },
  onLoad() {
    const app = getApp();
    const u = wx.getStorageSync('user') || {};
    // 保证 id 是真 openid 后 6 位
    if (app.globalData.openid && !u.id) {
      u.id = app.globalData.openid.slice(-6);
    }
    this.setData({ user: u, edit: { ...u } });
  },
  back() { wx.navigateBack(); },
  async pickAvatar() {
    const paths = await Auth.chooseImage({ count: 1 }).catch(() => null);
    if (!paths || !paths[0]) return;
    const local = paths[0];
    this.setData({ 'edit.avatar': local });
    // 后台上传云存储
    try {
      await C.ready();
      const fileID = await C.uploadImage(local, 'avatar');
      this.setData({ 'edit.avatar': fileID });
    } catch (e) {
      // 云未通 → 保留本地路径
    }
  },
  onName(e) { this.setData({ 'edit.nickname': e.detail.value }); },
  onRegion(e) { this.setData({ 'edit.region': e.detail.value }); },
  pickGender() {
    wx.showActionSheet({
      itemList: ['男','女','保密'],
      success: r => this.setData({ 'edit.gender': ['男','女','保密'][r.tapIndex] })
    });
  },
  async save() {
    if (this.data.saving) return;
    this.setData({ saving: true });
    wx.setStorageSync('user', this.data.edit);
    // 同步到云（可选）
    try {
      await C.ready();
      await C.db().collection('users').doc(this.data.edit.id || '_self').set({
        data: { ...this.data.edit, updatedAt: new Date() }
      });
    } catch (e) { /* 云未通也无妨 */ }
    this.setData({ saving: false });
    wx.showToast({ title: '已保存' });
    setTimeout(() => wx.navigateBack(), 500);
  }
});
