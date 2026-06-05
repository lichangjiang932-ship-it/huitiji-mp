const C = require('../../utils/cloud.js');
const ReportQueue = require('../../utils/report-queue.js');

Page({
  data: {
    reasons: ['违法违规','色情低俗','侵犯版权','政治敏感','虚假信息','骚扰广告','其他'],
    pickedIdx: -1,
    desc: '',
    images: [],
    submitting: false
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
  // F11: 真写入云端 reports 集合（失败回退本地 storage，至少留痕）
  async submit() {
    if (this.data.submitting) return;
    if (this.data.pickedIdx < 0) { wx.showToast({ title: '请选择举报类型', icon: 'none' }); return; }
    if (!this.data.desc) { wx.showToast({ title: '请填写描述', icon: 'none' }); return; }
    this.setData({ submitting: true });
    wx.showLoading({ title: '提交中...', mask: true });
    const payload = {
      reason: this.data.reasons[this.data.pickedIdx],
      desc: String(this.data.desc).slice(0, 1000),
      imageCount: this.data.images.length,
      createdAt: new Date().toISOString()
    };
    let ok = false;
    let imgFailedAll = false;
    try {
      await C.ready();
      // 先尝试上传图片到云存储
      const fileIDs = [];
      for (const local of this.data.images) {
        try {
          const fid = await require('../../utils/cloud.js').uploadImage(local, 'report');
          if (fid) fileIDs.push(fid);
        } catch (e) { /* 单张失败不阻塞其它 */ }
      }
      // M6: 选了图却一张都没传成功 → 明确反馈，不再静默吞掉
      imgFailedAll = this.data.images.length > 0 && fileIDs.length === 0;
      await C.db().collection('reports').add({
        data: { ...payload, images: fileIDs, serverAt: C.db().serverDate() }
      });
      ok = true;
    } catch (e) {
      // 云端失败 → 至少落本地，下次启动可上报
      ReportQueue.pushQueue({ ...payload, localImages: this.data.images });
    }
    wx.hideLoading();
    if (imgFailedAll) {
      wx.showToast({ title: '图片上传失败，请检查网络', icon: 'none', duration: 2500 });
    } else {
      wx.showToast({ title: ok ? '已收到，会尽快处理' : '已记录，下次联网上报', icon: 'none', duration: 1500 });
    }
    setTimeout(() => wx.navigateBack(), imgFailedAll ? 2500 : 1000);
    this.setData({ submitting: false });
  }
});
