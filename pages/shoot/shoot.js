const C = require('../../utils/cloud.js');
const Auth = require('../../utils/auth.js');

Page({
  data: {
    mode: 'wrong',
    quality: '普通',
    pageMode: '整页拍摄',
    tip: '为了保证图片质量，请正对文档拍摄',
    cameraAuthed: false,
    ctx: null,
    bookId: '',
    uploading: false
  },
  onLoad(q) {
    if (q && q.mode) this.setData({ mode: q.mode });
    if (q && q.bookId) this.setData({ bookId: q.bookId });
    this.requestCam();
  },
  async requestCam() {
    const ok = await Auth.request('scope.camera');
    if (ok) {
      this.setData({ cameraAuthed: true });
      this.data.ctx = wx.createCameraContext();
    }
  },
  camError(e) { console.warn('cam err', e.detail); },
  back() { wx.navigateBack(); },
  setQuality(e) { this.setData({ quality: e.currentTarget.dataset.q }); },
  setPageMode(e) { this.setData({ pageMode: e.currentTarget.dataset.p }); },
  setMode(e) { this.setData({ mode: e.currentTarget.dataset.m }); },
  async album() {
    const paths = await Auth.chooseImage({ count: 1, sourceType: ['album'] }).catch(() => null);
    if (paths && paths[0]) this.handleImage(paths[0]);
  },
  async shoot() {
    if (!this.data.cameraAuthed || !this.data.ctx) {
      const paths = await Auth.chooseImage({ count: 1, sourceType: ['camera','album'] }).catch(() => null);
      if (paths && paths[0]) this.handleImage(paths[0]);
      return;
    }
    this.data.ctx.takePhoto({
      quality: this.data.quality === '高清' ? 'high' : (this.data.quality === '演示' ? 'low' : 'normal'),
      success: (res) => this.handleImage(res.tempImagePath),
      fail: () => wx.showToast({ title: '拍照失败', icon: 'none' })
    });
  },
  async handleImage(tempPath) {
    if (this.data.uploading) return;
    // 拍完跳预览页，不再直接上传
    wx.navigateTo({
      url: '/pages/preview/preview?src=' + encodeURIComponent(tempPath) + '&bookId=' + (this.data.bookId || '')
    });
  }
});
