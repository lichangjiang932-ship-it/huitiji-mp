Page({
  data: {
    count: 0,
    showAnswer: false,
    layout: 'A4',
    column: 1,
    fontSize: '小',
    addAnswerSheet: true
  },
  onLoad(q) { if (q && q.count) this.setData({ count: parseInt(q.count) || 0 }); },
  back() { wx.navigateBack(); },
  toggleAns() { this.setData({ showAnswer: !this.data.showAnswer }); },
  toggleSheet() { this.setData({ addAnswerSheet: !this.data.addAnswerSheet }); },
  setCol(e) { this.setData({ column: parseInt(e.currentTarget.dataset.v) }); },
  setSize(e) { this.setData({ fontSize: e.currentTarget.dataset.v }); },
  preview() { wx.showToast({ title: 'PDF 预览待接入', icon: 'none' }); },
  download() { wx.showToast({ title: '下载需后端渲染', icon: 'none' }); },
  share() { wx.showShareMenu(); wx.showToast({ title: '右上角分享', icon: 'none' }); }
});
