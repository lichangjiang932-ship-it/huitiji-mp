const C = require('../../utils/cloud.js');
const Auth = require('../../utils/auth.js');
const G = require('../../utils/grade-state.js');

Page({
  data: { user: {}, edit: {}, saving: false, gpVisible: false },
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
    this.setData({ 'edit.avatar': local });
    // 后台上传云存储
    try {
      await C.ready();
      const fileID = await C.uploadImage(local, 'avatar');
      this.setData({ 'edit.avatar': fileID });
    } catch (e) {
      // 上传失败：回滚到原 avatar，避免把 wxfile:// 临时路径持久化
      this.setData({ 'edit.avatar': originalAvatar });
      wx.showToast({ title: '头像上传失败，请重试', icon: 'none' });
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
  pickStudentGrade() { this.setData({ gpVisible: true }); },
  onStudentGradePick(e) {
    const v = e.detail.value;
    this.setData({ 'edit.studentGrade': v, gpVisible: false });
  },
  onStudentGradeClose() { this.setData({ gpVisible: false }); },
  async save() {
    if (this.data.saving) return;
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
      }
    } catch (e) { /* 检测出错不阻断 */ }
    // 合并写本地缓存：edit 是 onLoad 时的浅拷贝，期间云端可能更新 vip 等字段，
    // 整对象覆盖会丢，必须 merge。
    const cur = wx.getStorageSync('user') || {};
    wx.setStorageSync('user', { ...cur, ...this.data.edit, updatedAt: Date.now() });
    // 就读年级同步到全局年级源，所有页面下次 onShow 自动跟上
    if (this.data.edit && this.data.edit.studentGrade) {
      G.setGrade(this.data.edit.studentGrade);
    }
    // 同步资料字段到云：走 setProfile 白名单。avatar 仅在已上传为 cloud:// fileID 时上报
    //（pickAvatar 失败会回滚为原值，不会把 wxfile:// 临时路径传上去；服务端也只收私有段 cloud://）。
    // 敏感字段（vip/vipExpireAt 等）不在白名单内，前端无法越权写。
    try {
      const edit = this.data.edit || {};
      const payload = {};
      if (typeof edit.ageGroup === 'string') payload.ageGroup = edit.ageGroup;
      if (typeof edit.aiConsent === 'boolean') payload.aiConsent = edit.aiConsent;
      if (typeof edit.hintDismissed === 'boolean') payload.hintDismissed = edit.hintDismissed;
      if (typeof edit.avatar === 'string' && edit.avatar.indexOf('cloud://') === 0) payload.avatar = edit.avatar;
      ['studentGrade', 'nickname', 'region', 'gender'].forEach(k => {
        if (typeof edit[k] === 'string' && edit[k]) payload[k] = edit[k];
      });
      if (Object.keys(payload).length) {
        await C.call('setProfile', payload);
      }
    } catch (e) { /* 云未通也无妨，本地已落盘 */ }
    this.setData({ saving: false });
    wx.showToast({ title: '已保存' });
    setTimeout(() => wx.navigateBack(), 500);
  }
});
