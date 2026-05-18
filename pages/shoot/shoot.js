Page({
  data: {
    mode: 'wrong',          // wrong | erase | compose
    quality: '普通',         // 高清 | 普通 | 演示
    pageMode: '整页拍摄',    // 整页拍摄 | 跨页拍摄
    tip: '为了保证图片质量，请正对文档拍摄',
    cameraAuthed: false,
    ctx: null
  },
  onLoad(q) {
    if (q && q.mode) this.setData({ mode: q.mode });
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
  shoot() {
    if (!this.data.cameraAuthed || !this.data.ctx) {
      wx.chooseMedia({
        count: 1, mediaType: ['image'], sourceType: ['camera', 'album'],
        success: () => wx.showToast({ title: '已拍摄（A 档不识别）', icon: 'success' })
      });
      return;
    }
    this.data.ctx.takePhoto({
      quality: this.data.quality === '高清' ? 'high' : 'normal',
      success: (res) => {
        wx.showToast({ title: '已拍摄', icon: 'success' });
        console.log('photo:', res.tempImagePath);
      },
      fail: () => wx.showToast({ title: '拍照失败', icon: 'none' })
    });
  },
  album() {
    wx.chooseMedia({ count: 9, mediaType: ['image'], sourceType: ['album'] });
  }
});
