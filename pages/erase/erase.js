Page({
  data: {
    imgSrc: '',
    mode: 'auto',  // auto | manual
    brushSize: 30,
    strokes: []    // 手动擦除轨迹
  },
  onLoad(q) {
    if (q && q.src) this.setData({ imgSrc: decodeURIComponent(q.src) });
  },
  back() { wx.navigateBack(); },
  pickPhoto() {
    wx.chooseMedia({
      count: 1, mediaType: ['image'], sourceType: ['camera','album'],
      success: r => this.setData({ imgSrc: r.tempFiles[0].tempFilePath })
    });
  },
  setMode(e) { this.setData({ mode: e.currentTarget.dataset.m }); },
  setBrush(e) { this.setData({ brushSize: e.detail.value }); },
  undo() {
    const s = [...this.data.strokes];
    s.pop();
    this.setData({ strokes: s });
  },
  reset() { this.setData({ strokes: [] }); },
  apply() {
    wx.showLoading({ title: '擦除中...' });
    setTimeout(() => {
      wx.hideLoading();
      wx.showToast({ title: '需后端图像处理', icon: 'none' });
    }, 800);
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
