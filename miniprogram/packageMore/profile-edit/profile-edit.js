const C = require('../../utils/cloud.js');
const Auth = require('../../utils/auth.js');
const G = require('../../utils/grade-state.js');
const ProfileSync = require('../../utils/profile-sync.js');

Page({
  data: { user: {}, edit: {}, saving: false, avatarUploading: false, gpVisible: false },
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
    const originalAvatar = (this.data.edit && this.data.edit.avatar) || '';
    this.setData({ 'edit.avatar': local, avatarUploading: true });
    // 后台上传云存储
    try {
      const fileID = await ProfileSync.uploadAvatar(local);
      this.setData({ 'edit.avatar': fileID });
    } catch (e) {
      // 上传失败：回滚到原 avatar，避免把 wxfile:// 临时路径持久化
      this.setData({ 'edit.avatar': originalAvatar });
      wx.showToast({ title: '头像上传失败，请重试', icon: 'none' });
    } finally {
      this.setData({ avatarUploading: false });
    }
  },
  onName(e) { this.setData({ 'edit.nickname': e.detail.value }); },
  onRegion(e) { this.setData({ 'edit.region': e.detail.value }); },
  onSchool(e) { this.setData({ 'edit.school': e.detail.value }); },
  pickGender() {
    wx.showActionSheet({
      itemList: ['男','女','保密'],
      success: r => this.setData({ 'edit.gender': ['男','女','保密'][r.tapIndex] })
    });
  },
  pickStudentGrade() { this.setData({ gpVisible: true }); },
  onStudentGradePick(e) {
    const v = e.detail.value;
    this.setData({ 'edit.studentGrade': v, gpVisible: false });
  },
  onStudentGradeClose() { this.setData({ gpVisible: false }); },
  async save() {
    if (this.data.saving) return;
    if (this.data.avatarUploading) {
      wx.showToast({ title: '头像上传中，请稍候', icon: 'none' });
      return;
    }
    this.setData({ saving: true });
    // I9: 昵称内容安全检测
    try {
      const nick = (this.data.edit && this.data.edit.nickname) || '';
      if (nick) {
        const sec = await C.call('secCheck', { type: 'text', value: nick }).catch(() => null);
        if (sec && sec.ok && sec.safe === false) {
          this.setData({ saving: false });
          wx.showModal({ title: '昵称不合适', content: '昵称含不适宜内容，请修改后重试', showCancel: false });
          return;
        }
        if (!sec) {
          wx.showToast({ title: '安全检测暂不可用，联网后将复核', icon: 'none', duration: 2000 });
        }
      }
    } catch (e) { /* 检测出错不阻断 */ }
    // 合并写本地缓存：edit 是 onLoad 时的浅拷贝，期间云端可能更新 vip 等字段，
    // 整对象覆盖会丢，必须 merge。
    const cur = wx.getStorageSync('user') || {};
    const nextUser = { ...cur, ...this.data.edit, updatedAt: Date.now() };
    wx.setStorageSync('user', nextUser);
    // 就读年级同步到全局年级源，所有页面下次 onShow 自动跟上
    if (this.data.edit && this.data.edit.studentGrade) {
      G.setGrade(this.data.edit.studentGrade);
    }
    // 同步失败会保留待重试补丁；空字符串也要同步，允许用户清空可选资料。
    const syncResult = await ProfileSync.syncProfile(nextUser);
    this.setData({ saving: false });
    wx.showToast({ title: syncResult.ok ? '已保存' : '已保存，联网后同步', icon: 'none' });
    setTimeout(() => wx.navigateBack(), 500);
  }
});
