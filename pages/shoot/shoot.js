const C = require('../../utils/cloud.js');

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
  requestCam() {
    wx.authorize({
      scope: 'scope.camera',
      success: () => {
        this.setData({ cameraAuthed: true });
        this.data.ctx = wx.createCameraContext();
      },
      fail: () => wx.showToast({ title: '需要相机权限', icon: 'none' })
    });
  },
  camError(e) { console.warn('cam err', e.detail); },
  back() { wx.navigateBack(); },
  setQuality(e) { this.setData({ quality: e.currentTarget.dataset.q }); },
  setPageMode(e) { this.setData({ pageMode: e.currentTarget.dataset.p }); },
  setMode(e) { this.setData({ mode: e.currentTarget.dataset.m }); },
  album() {
    wx.chooseMedia({
      count: 1, mediaType: ['image'], sourceType: ['album'],
      success: (r) => this.handleImage(r.tempFiles[0].tempFilePath)
    });
  },
  shoot() {
    if (!this.data.cameraAuthed || !this.data.ctx) {
      wx.chooseMedia({
        count: 1, mediaType: ['image'], sourceType: ['camera','album'],
        success: (r) => this.handleImage(r.tempFiles[0].tempFilePath)
      });
      return;
    }
    this.data.ctx.takePhoto({
      quality: this.data.quality === '高清' ? 'high' : 'normal',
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
