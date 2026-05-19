const C = require('../../utils/cloud.js');
const Auth = require('../../utils/auth.js');

Page({
  data: {
    // 相机
    cameraAuthed: false,
    cameraCtx: null,
    // 图片
    imgSrc: '',
    originalSrc: '',
    erasedSrc: '',
    tip: '请正对试卷拍摄，确保画面清晰完整',
    uploading: false
  },
  onLoad(q) {
    if (q && q.src) {
      const s = decodeURIComponent(q.src);
      this.setData({ imgSrc: s, originalSrc: s });
    } else {
      this.requestCam();
    }
  },
  async requestCam() {
    const ok = await Auth.request('scope.camera');
    if (ok) {
      this.setData({ cameraAuthed: true });
      this.data.cameraCtx = wx.createCameraContext();
    }
  },
  camError(e) { console.warn('cam err', e.detail); },
  back() { wx.navigateBack(); },

  // 拍照
  shoot() {
    if (!this.data.cameraAuthed || !this.data.cameraCtx) {
      wx.showToast({ title: '相机未就绪', icon: 'none' });
      return;
    }
    this.data.cameraCtx.takePhoto({
      quality: 'high',
      success: (res) => {
        this.setData({
          imgSrc: res.tempImagePath,
          originalSrc: res.tempImagePath,
          erasedSrc: ''
        });
      },
      fail: () => wx.showToast({ title: '拍照失败', icon: 'none' })
    });
  },

  // 从相册选图
  album() {
    Auth.chooseImage({ count: 1, sourceType: ['album'] }).then((paths) => {
      if (paths && paths[0]) {
        this.setData({
          imgSrc: paths[0],
          originalSrc: paths[0],
          erasedSrc: ''
        });
      }
    }).catch(() => {});
  },

  // 重拍
  retake() {
    this.setData({ imgSrc: '', originalSrc: '', erasedSrc: '', tip: '请正对试卷拍摄，确保画面清晰完整' });
    if (!this.data.cameraAuthed) this.requestCam();
  },

  // 切换原图/擦除图
  toggleOriginal() {
    if (!this.data.erasedSrc) return;
    const showOrig = this.data.imgSrc === this.data.originalSrc;
    this.setData({ imgSrc: showOrig ? this.data.erasedSrc : this.data.originalSrc });
  },

  // 开始擦除
  async apply() {
    if (!this.data.originalSrc) {
      wx.showToast({ title: '请先拍摄试卷', icon: 'none' });
      return;
    }
    // 有缓存直接切换
    if (this.data.erasedSrc) {
      this.setData({ imgSrc: this.data.erasedSrc });
      wx.showToast({ title: '已切换为擦除图' });
      return;
    }
    wx.showLoading({ title: '上传图片...', mask: true });
    try {
      const fileID = await C.uploadImage(this.data.originalSrc, 'erase');
      wx.showLoading({ title: '擦除中...', mask: true });
      const r = await C.call('eraseHandwriting', { fileID });
      wx.hideLoading();
      const ok = r && r.ok;
      const msg = (r && r.msg) || '擦除失败';
      const pending = r && r.pending;
      if (!ok) {
        wx.showModal({
          title: pending ? '功能开发中' : '擦除失败',
          content: pending
            ? '试卷擦除服务暂未启用，我们正在接入图像处理后端，敬请期待。'
            : msg,
          showCancel: false
        });
        return;
      }
      // 下载 tempURL 到本地以便预览
      const dl = await wx.cloud.downloadFile({ fileID: r.erasedFileID });
      this.setData({ erasedSrc: dl.tempFilePath, imgSrc: dl.tempFilePath });
      wx.showToast({ title: '擦除完成' });
    } catch (e) {
      wx.hideLoading();
      wx.showModal({
        title: '功能开发中',
        content: '试卷擦除服务暂未启用，我们正在接入图像处理后端，敬请期待。',
        showCancel: false
      });
    }
  },

  // 保存到相册
  save() {
    if (!this.data.imgSrc) { wx.showToast({ title: '请先拍摄试卷', icon: 'none' }); return; }
    wx.saveImageToPhotosAlbum({
      filePath: this.data.imgSrc,
      success: () => wx.showToast({ title: '已保存到相册' }),
      fail: (e) => {
        const msg = e && e.errMsg || '';
        if (msg.includes('auth deny') || msg.includes('authorize')) {
          wx.showModal({ title: '需要权限', content: '请允许保存到相册', showCancel: false });
        } else if (msg.includes('cancel')) {
          wx.showToast({ title: '已取消', icon: 'none' });
        } else {
          wx.showToast({ title: '保存失败', icon: 'none' });
        }
      }
    });
  }
});
