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
    // data-i 经 WXML→JS 常变成字符串，必须先转数字再按下标比较，否则 x(数字)!==i(字符串) 永远成立、删不掉。
    const i = Number(e.currentTarget.dataset.i);
    if (!Number.isInteger(i)) return;
    this.setData({ images: this.data.images.filter((_, x) => x !== i) });
  },
  async _persistPendingImages(images) {
    if (!wx.saveFile) return images;
    return Promise.all(images.map(async (image) => {
      if (!image.localPath || image.fileID) return image;
      try {
        const saved = await new Promise((resolve, reject) => {
          wx.saveFile({ tempFilePath: image.localPath, success: resolve, fail: reject });
        });
        return { ...image, localPath: saved.savedFilePath || image.localPath };
      } catch (e) {
        return image;
      }
    }));
  },
  // F11: 真写入云端 reports 集合（失败回退本地 storage，至少留痕）
  async submit() {
    if (this.data.submitting) return;
    if (this.data.pickedIdx < 0) { wx.showToast({ title: '请选择举报类型', icon: 'none' }); return; }
    if (!this.data.desc) { wx.showToast({ title: '请填写描述', icon: 'none' }); return; }
    this.setData({ submitting: true });
    wx.showLoading({ title: '提交中...', mask: true });
    const gd = (getApp() && getApp().globalData) || {};
    const payload = {
      reason: this.data.reasons[this.data.pickedIdx],
      desc: String(this.data.desc).slice(0, 1000),
      imageCount: this.data.images.length,
      createdAt: new Date().toISOString(),
      // 排障字段：环境 + 版本，便于运营后台定位（app.js 离线重传会原样写回）
      envType: gd.envType || '',
      version: gd.version || ''
    };
    const imageRefs = this.data.images.map(localPath => ({ localPath, fileID: '' }));
    let ok = false;
    let imgFailedAll = false;
    try {
      await C.ready();
      // 内容安全边界：举报描述是 UGC，运营后台会查看/流转，先过云端 msgSecCheck。
      // 命中违规直接拦下；能力未开通 / 检测异常则 fail-open，不阻断正常反馈。
      try {
        const sec = await C.call('secCheck', { type: 'text', value: payload.desc });
        if (sec && sec.ok && sec.safe === false) {
          wx.hideLoading();
          this.setData({ submitting: false });
          wx.showToast({ title: sec.msg || '描述含不适宜内容，请修改后再提交', icon: 'none', duration: 2500 });
          return;
        }
      } catch (e) { /* 检测不可用 → 放行 */ }
      // 先尝试上传图片到云存储
      for (const image of imageRefs) {
        try {
          const fid = await C.uploadImage(image.localPath, 'report');
          if (fid) {
            image.fileID = fid;
            image.localPath = '';
          }
        } catch (e) { /* 单张失败不阻塞其它 */ }
      }
      // 部分图片失败时，只对失败的图片排队重试，已成功的 fileID 直接提交云函数
      const failedImages = imageRefs.filter(img => !img.fileID);
      imgFailedAll = this.data.images.length > 0 && failedImages.length === imageRefs.length;
      const fileIDs = imageRefs.map(image => image.fileID).filter(Boolean);
      // 2026-09：反馈提交统一走 submitReport 云函数（限流 + 内容安全 + fileID 归属校验 + 字段白名单），
      // 替代前端直写 reports 集合。云函数返回 ok 即视为提交成功；失败走离线队列。
      const submitRes = await C.call('submitReport', {
        reason: payload.reason,
        desc: payload.desc,
        images: fileIDs,
        version: payload.version,
        envType: payload.envType
      });
      if (!submitRes || !submitRes.ok) {
        throw new Error((submitRes && submitRes.msg) || 'submit_failed');
      }
      // 对失败的图片单独排队，下次启动补传
      if (failedImages.length) {
        const pending = await this._persistPendingImages(failedImages);
        ReportQueue.pushQueue({ ...payload, images: pending });
      }
      ok = true;
    } catch (e) {
      // 云端失败 → 保存未上传截图并记录已上传 fileID，下次启动只补缺失部分。
      const images = await this._persistPendingImages(imageRefs);
      ReportQueue.pushQueue({ ...payload, images });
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
