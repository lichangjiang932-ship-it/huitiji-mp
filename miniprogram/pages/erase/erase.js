const C = require('../../utils/cloud.js');
const Auth = require('../../utils/auth.js');
const Log = require('../../utils/log.js');
const { friendly } = require('../../utils/err-msg.js');

Page({
  data: {
    // 相机
    cameraAuthed: false,
    cameraCtx: null,
    // 图片
    imgSrc: '',
    originalSrc: '',
    erasedSrc: '',
    uploading: false
  },
  onLoad(q) {
    // P2-2: 首次进入强制弹免责声明（财产一次后不再弹）
    const flag = wx.getStorageSync('eraseDisclaimerAck');
    if (!flag) {
      wx.showModal({
        title: '仅供复习复拾使用',
        content: '该功能仅用于护本人试卷手写笔迹的复拾助学。\n\n严禁用于：\n· 偷取其他学生 / 老师原卷\n· 重生提交、二次作答\n· 商业用途、公开传播\n\n点击同意即表示您已阅读并接受上述约束。',
        confirmText: '同意',
        cancelText: '返回',
        confirmColor: '#3ec28f',
        success: (r) => {
          if (r.confirm) {
            wx.setStorageSync('eraseDisclaimerAck', { at: Date.now(), v: 1 });
            this._afterLoad(q);
          } else {
            wx.navigateBack();
          }
        },
        fail: () => wx.navigateBack()
      });
      return;
    }
    this._afterLoad(q);
  },
  _afterLoad(q) {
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
  camError(e) { Log.warn('cam err', e.detail); },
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
    this.setData({ imgSrc: '', originalSrc: '', erasedSrc: '' });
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
    let compressed = this.data.originalSrc;
    try {
      const cr = await wx.compressImage({ src: this.data.originalSrc, quality: 80 });
      if (cr && cr.tempFilePath) compressed = cr.tempFilePath;
    } catch (_) { /* 压缩失败用原图 */ }
    let fileID;
    try {
      fileID = await C.uploadImage(compressed, 'erase');
    } catch (e) {
      wx.hideLoading();
      wx.showToast({ title: '上传失败，请检查网络', icon: 'none' });
      return;
    }
    let r;
    try {
      wx.showLoading({ title: '擦除中...', mask: true });
      r = await C.call('eraseHandwriting', { fileID });
      wx.hideLoading();
    } catch (e) {
      // 网络/调用层异常：按框架错误归类（超时/断网等），可重试。
      wx.hideLoading();
      wx.showToast({ title: friendly(e), icon: 'none' });
      return;
    }
    const ok = r && r.ok;
    if (!ok) {
      // 按云函数返回的 code 分支文案：feature_disabled 才说"功能开发中"，
      // 其余（上传/下载/配额/巨图/限频等）给可区分、可重试的提示，不再一句话吞掉所有失败。
      if (r && r.code === 'feature_disabled') {
        wx.showModal({
          title: '功能开发中',
          content: '试卷擦除正在测试，预计下个版本上线',
          showCancel: false
        });
      } else {
        wx.showToast({ title: friendly(r), icon: 'none' });
      }
      return;
    }
    let dl;
    try {
      dl = await wx.cloud.downloadFile({ fileID: r.erasedFileID });
    } catch (e) {
      wx.showToast({ title: friendly(e) || '下载失败，请重试', icon: 'none' });
      return;
    }
    this.setData({ erasedSrc: dl.tempFilePath, imgSrc: dl.tempFilePath });
    wx.showToast({ title: '擦除完成' });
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
