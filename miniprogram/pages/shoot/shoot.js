const C = require('../../utils/cloud.js');
const { friendly } = require('../../utils/err-msg.js');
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
    uploading: false,
    multiPages: [],   // 跨页模式下收集的所有页
    lastPage: ''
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
  setQuality(e) {
    const q = e.currentTarget.dataset.q;
    const tip = q === '演示'
      ? '演示模式: 低质量, 适合快速测试'
      : (q === '高清' ? '高清模式: 高质量, 上传较慢' : '为了保证图片质量，请正对文档拍摄');
    this.setData({ quality: q, tip });
  },
  setPageMode(e) {
    const p = e.currentTarget.dataset.p;
    const tip = p === '跨页拍摄'
      ? '连续拍摄多页，完成后点击继续'
      : '为了保证图片质量，请正对文档拍摄';
    this.setData({ pageMode: p, tip });
    if (p === '整页拍摄') this.setData({ multiPages: [], lastPage: '' });
  },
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
      fail: () => wx.showToast({ title: '拍照没成，再拍一张看看', icon: 'none' })
    });
  },
  async handleImage(tempPath) {
    if (this.data.uploading) return;
    if (this.data.pageMode === '跨页拍摄') {
      // 跨页模式：这里收集，不跳预览
      const pages = [...this.data.multiPages, tempPath];
      this.setData({ multiPages: pages, lastPage: tempPath });
      wx.showToast({ title: `已收集 ${pages.length} 页`, icon: 'none', duration: 800 });
      return;
    }
    this.setData({ uploading: true });
    wx.navigateTo({
      url: '/pages/preview/preview?src=' + encodeURIComponent(tempPath) + '&bookId=' + (this.data.bookId || '') + '&flow=' + this.data.mode,
      complete: () => this.setData({ uploading: false })
    });
  },

  // 跨页：完成拍摄后跳预览页(必须至少 2 张)
  finishMulti() {
    if (!this.data.multiPages.length) {
      wx.showToast({ title: '还没拍任何页', icon: 'none' });
      return;
    }
    if (this.data.multiPages.length < 2) {
      wx.showToast({ title: '跨页拍摄至少需要 2 张', icon: 'none' });
      return;
    }
    // 临时存一下，预览页从 globalData 读
    const app = getApp();
    app.globalData.multiPagesTemp = this.data.multiPages;
    wx.navigateTo({
      url: '/pages/preview/preview?multi=1&bookId=' + (this.data.bookId || '') + '&flow=' + this.data.mode
    });
    this.setData({ multiPages: [], lastPage: '' });
  },

  // 删掉某一页
  delPage(e) {
    const i = e.currentTarget.dataset.i;
    const pages = this.data.multiPages.filter((_, idx) => idx !== i);
    this.setData({ multiPages: pages, lastPage: pages.length ? pages[pages.length - 1] : '' });
  }
});
