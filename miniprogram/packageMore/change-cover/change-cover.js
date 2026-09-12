const C = require('../../utils/cloud.js');
// cover-presets 只被 packageMore 两页使用，故随分包放（主包不背未使用 JS，过体积审计）
const Covers = require('../cover-presets.js');
const Log = require('../../utils/log.js');

Page({
  data: {
    bookId: '',
    bookName: '',
    covers: [...Covers.IMG_COVERS, Covers.UPLOAD_PLACEHOLDER],
    pickedCover: '',
    pickedCoverImage: '',
    saving: false
  },

  async onLoad(q) {
    if (!q || !q.id) {
      wx.showToast({ title: '缺 bookId', icon: 'none' });
      setTimeout(() => wx.navigateBack(), 600);
      return;
    }
    this.setData({ bookId: q.id, bookName: decodeURIComponent(q.name || '') });
    // 云不可用时保留内置封面继续可选，不再让 rejection 逃逸（本函数原先无 try）。
    await C.withCloud(
      async () => {
        const signed = await Covers.signCoverImages(this.data.covers);
        this.setData({ covers: signed });
      },
      (reason) => { Log.warn('[change-cover] 封面签名降级', reason); }
    );
  },

  back() { wx.navigateBack(); },

  pickCover(e) {
    const id = e.currentTarget.dataset.id;
    const found = this.data.covers.find(c => c.id === id);
    if (id === 'upload' && !(found && found.image)) {
      this.tryUploadCustom();
      return;
    }
    this.setData({
      pickedCover: id,
      pickedCoverImage: (found && found.imageUrl) || ''
    });
  },

  async tryUploadCustom() {
    try {
      wx.showLoading({ title: '上传中...', mask: true });
      const { fileID, tempURL } = await Covers.uploadCustomCover();
      wx.hideLoading();
      const covers = this.data.covers.map(c =>
        c.id === 'upload' ? { id: 'upload', cls: 'img custom', image: fileID, imageUrl: tempURL } : c
      );
      this.setData({
        covers,
        pickedCover: 'upload',
        pickedCoverImage: tempURL
      });
      wx.showToast({ title: '已选为封面' });
    } catch (e) {
      wx.hideLoading();
      Log.warn('[change-cover] 上传失败:', e && (e.errMsg || e.message));
      wx.showToast({ title: '上传失败', icon: 'none' });
    }
  },

  async save() {
    if (this.data.saving) return;
    const picked = this.data.covers.find(c => c.id === this.data.pickedCover);
    if (!picked || !picked.image) {
      wx.showToast({ title: '请先选封面', icon: 'none' });
      return;
    }
    this.setData({ saving: true });
    try {
      // callOk：bookOps.rename 业务失败返回 {ok:false} 而不抛错，用 call() 会假成功。
      await C.callOk('bookOps', {
        op: 'rename',
        id: this.data.bookId,
        name: this.data.bookName,  // bookOps rename 要求带 name; 用原 name 不变
        cover: this.data.pickedCover,
        coverImage: picked.image
      });
      wx.showToast({ title: '封面已更新' });
      setTimeout(() => wx.navigateBack(), 500);
    } catch (e) {
      Log.warn('[change-cover] save failed:', e && (e.errMsg || e.message));
      wx.showToast({ title: '保存失败', icon: 'none' });
    } finally {
      this.setData({ saving: false });
    }
  }
});
