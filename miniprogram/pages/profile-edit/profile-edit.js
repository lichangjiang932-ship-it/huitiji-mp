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
    wx.setStorageSync('user', this.data.edit);
    // 就读年级同步到全局年级源，所有页面下次 onShow 自动跟上
    if (this.data.edit && this.data.edit.studentGrade) {
      G.setGrade(this.data.edit.studentGrade);
    }
    // 同步到云（可选）：按 openid 查现有档案，有则更新，无则新增
    try {
      await C.ready();
      const app = getApp();
      const openid = (app && app.globalData && app.globalData.openid) || '';
      if (openid) {
        const r = await C.db().collection('users').where({ _openid: openid }).limit(1).get();
        const payload = { ...this.data.edit, updatedAt: C.db().serverDate() };
        if (r.data && r.data.length) {
          await C.db().collection('users').doc(r.data[0]._id).update({ data: payload });
        } else {
          await C.db().collection('users').add({ data: { ...payload, _openid: openid } });
        }
      }
    } catch (e) { /* 云未通也无妨 */ }
    this.setData({ saving: false });
    wx.showToast({ title: '已保存' });
    setTimeout(() => wx.navigateBack(), 500);
  }
});
