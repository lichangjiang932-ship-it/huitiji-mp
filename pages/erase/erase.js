const C = require('../../utils/cloud.js');

Page({
  data: {
    imgSrc: '',
    originalSrc: '',
    erasedSrc: '',
    mode: 'auto'
  },
  onLoad(q) {
    if (q && q.src) {
      const s = decodeURIComponent(q.src);
      this.setData({ imgSrc: s, originalSrc: s });
    }
  },
  back() { wx.navigateBack(); },
  pickPhoto() {
    wx.chooseMedia({
      count: 1, mediaType: ['image'], sourceType: ['camera','album'],
      success: r => {
        const p = r.tempFiles[0].tempFilePath;
        this.setData({ imgSrc: p, originalSrc: p, erasedSrc: '' });
      }
    });
  },
  toggleOriginal() {
    if (!this.data.erasedSrc) return;
    const showOrig = this.data.imgSrc === this.data.originalSrc;
    this.setData({ imgSrc: showOrig ? this.data.erasedSrc : this.data.originalSrc });
  },
  async apply() {
    if (!this.data.originalSrc) {
      wx.showToast({ title: '先选试卷图', icon: 'none' });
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
      const ok = r && r.result && r.result.ok;
      const msg = (r && r.result && r.result.msg) || '擦除失败';
      const pending = r && r.result && r.result.pending;
      if (!ok) {
        wx.showModal({
          title: pending ? '功能开发中' : '擦除失败',
          content: pending
            ? '试卷擦除服务暂未启用,我们正在接入图像处理后端,敬请期待。'
            : msg,
          showCancel: false
        });
        return;
      }
      // 下载 tempURL 到本地以便预览
      const dl = await wx.cloud.downloadFile({ fileID: r.result.erasedFileID });
      this.setData({ erasedSrc: dl.tempFilePath, imgSrc: dl.tempFilePath });
      wx.showToast({ title: '擦除完成' });
    } catch (e) {
      wx.hideLoading();
      wx.showModal({
        title: '功能开发中',
        content: '试卷擦除服务暂未启用,我们正在接入图像处理后端,敬请期待。',
        showCancel: false
      });
    }
  },
  reset() {
    this.setData({ imgSrc: this.data.originalSrc, erasedSrc: '' });
  },
  save() {
    if (!this.data.imgSrc) { wx.showToast({ title: '先选图', icon: 'none' }); return; }
    wx.saveImageToPhotosAlbum({
      filePath: this.data.imgSrc,
      success: () => wx.showToast({ title: '已保存到相册' }),
      fail: () => wx.showToast({ title: '取消', icon: 'none' })
    });
  }
});
