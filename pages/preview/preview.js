const C = require('../../utils/cloud.js');

Page({
  data: {
    imgSrc: '',
    imgW: 0, imgH: 0,
    canvasW: 0, canvasH: 0,
    rects: [],            // [{x,y,w,h,label,subject,grade,term}]
    drawing: false,
    startX: 0, startY: 0,
    curRect: null,
    showHintToast: true,
    showOriginal: true,
    showLabelInput: false,
    labelText: '',
    showPicker: false,
    bookId: ''
  },

  onLoad(q) {
    if (q && q.src) this.setData({ imgSrc: decodeURIComponent(q.src) });
    if (q && q.bookId) this.setData({ bookId: q.bookId });
    const sys = wx.getSystemInfoSync();
    const cw = sys.windowWidth;
    // 先按屏幕宽，等图片元数据回来再算高
    this.setData({ canvasW: cw, canvasH: Math.round(cw * 4 / 3) });
    setTimeout(() => this.setData({ showHintToast: false }), 1800);
  },

  back() { wx.navigateBack(); },

  toggleOriginal() { this.setData({ showOriginal: !this.data.showOriginal }); },

  onImgLoad(e) {
    const { width, height } = e.detail;
    const cw = this.data.canvasW;
    const ch = Math.round(cw * height / width);
    this.setData({ imgW: width, imgH: height, canvasH: ch });
  },

  // 触摸：画矩形
  tStart(e) {
    const t = e.touches[0];
    this.setData({
      drawing: true,
      startX: t.x, startY: t.y,
      curRect: { x: t.x, y: t.y, w: 0, h: 0 }
    });
  },
  tMove(e) {
    if (!this.data.drawing) return;
    const t = e.touches[0];
    const x = Math.min(this.data.startX, t.x);
    const y = Math.min(this.data.startY, t.y);
    const w = Math.abs(t.x - this.data.startX);
    const h = Math.abs(t.y - this.data.startY);
    this.setData({ curRect: { x, y, w, h } });
  },
  tEnd() {
    const r = this.data.curRect;
    this.setData({ drawing: false, curRect: null });
    if (!r || r.w < 24 || r.h < 24) return;  // 太小忽略
    const rects = [...this.data.rects, { ...r, label: '' }];
    this.setData({ rects });
  },

  delRect(e) {
    const i = e.currentTarget.dataset.i;
    const rects = this.data.rects.filter((_, idx) => idx !== i);
    this.setData({ rects });
  },

  addMore() {
    wx.navigateBack();
  },

  next() {
    if (!this.data.rects.length) {
      wx.showToast({ title: '请先框选错题', icon: 'none' });
      return;
    }
    this.setData({ showLabelInput: true });
  },

  onLabel(e) { this.setData({ labelText: e.detail.value }); },
  cancelLabel() { this.setData({ showLabelInput: false, labelText: '' }); },
  confirmLabel() {
    this.setData({ showLabelInput: false, showPicker: true });
  },

  closePicker() { this.setData({ showPicker: false }); },

  async onPicked(e) {
    const { subject, grade, term } = e.detail;
    this.setData({ showPicker: false });
    wx.showLoading({ title: '保存中...' });

    try {
      const fileID = await C.uploadImage(this.data.imgSrc, 'wrong');
      for (const r of this.data.rects) {
        await C.call('addWrong', {
          bookId: this.data.bookId || 'all',
          subject, grade: grade + (term ? term : ''),
          imageFileID: fileID,
          title: this.data.labelText || '',
          source: '框选'
        });
      }
      wx.hideLoading();
      wx.redirectTo({ url: '/pages/success/success?count=' + this.data.rects.length });
    } catch (err) {
      wx.hideLoading();
      // 本地降级
      const list = wx.getStorageSync('wrongList') || [];
      this.data.rects.forEach((r, i) => {
        list.unshift({
          id: 'w' + Date.now() + '-' + i,
          subject, grade,
          tempPath: this.data.imgSrc,
          title: this.data.labelText,
          createdAt: new Date().toLocaleString()
        });
      });
      wx.setStorageSync('wrongList', list);
      wx.redirectTo({ url: '/pages/success/success?count=' + this.data.rects.length });
    }
  }
});
