Page({
  data: {
    reasons: ['违法违规','色情低俗','侵犯版权','政治敏感','虚假信息','骚扰广告','其他'],
    pickedIdx: -1,
    desc: '',
    images: []
  },
  back() { wx.navigateBack(); },
  pick(e) { this.setData({ pickedIdx: parseInt(e.currentTarget.dataset.i) }); },
  onDesc(e) { this.setData({ desc: e.detail.value }); },
  addImg() {
    wx.chooseMedia({
      count: 3 - this.data.images.length, mediaType: ['image'],
      success: r => {
        const imgs = [...this.data.images, ...r.tempFiles.map(f => f.tempFilePath)];
        this.setData({ images: imgs.slice(0, 3) });
      }
    });
  },
  delImg(e) {
    const i = e.currentTarget.dataset.i;
    this.setData({ images: this.data.images.filter((_, x) => x !== i) });
  },
  submit() {
    if (this.data.pickedIdx < 0) { wx.showToast({ title: '请选择举报类型', icon: 'none' }); return; }
    if (!this.data.desc) { wx.showToast({ title: '请填写描述', icon: 'none' }); return; }
    wx.showLoading({ title: '提交中...' });
    setTimeout(() => {
      wx.hideLoading();
      wx.showToast({ title: '已收到，会尽快处理' });
      setTimeout(() => wx.navigateBack(), 1000);
    }, 600);
  }
});
