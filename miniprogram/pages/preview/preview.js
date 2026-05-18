const C = require('../../utils/cloud.js');
const { normalizeGrade } = require('../../utils/grade.js');

Page({
  data: {
    imgSrc: '',
    originalSrc: '',  // 保留原图以便重置
    erasedSrc: '',    // 去手迹后的图 (缓存，避免重复调云函数)
    imgW: 0, imgH: 0,
    canvasW: 0, canvasH: 0,
    rotation: 0,      // 0/90/180/270
    mode: 'select',   // select | crop | rotate | annotate
    rects: [],        // 选区
    annotations: [],  // [{type: 'pen', points: [[x,y],...]}]
    crop: null,       // {x,y,w,h}
    drawing: false,
    startX: 0, startY: 0,
    curRect: null,
    curStroke: null,
    showHintToast: true,
    showOriginal: true,
    showLabelInput: false,
    labelText: '',
    showPicker: false,
    bookId: '',
    multiPages: [],
    currentPageIdx: 0,
    isMulti: false,
    multiPageRects: {},
    printMode: false,
    printSrc: ''
  },

  onLoad(q) {
    const app = getApp();
    if (q && q.multi && app.globalData.multiPagesTemp) {
      // 跨页模式
      const pages = app.globalData.multiPagesTemp;
      app.globalData.multiPagesTemp = null;
      this.setData({
        multiPages: pages,
        imgSrc: pages[0],
        originalSrc: pages[0],
        currentPageIdx: 0,
        isMulti: true
      });
    } else if (q && q.src) {
      const s = decodeURIComponent(q.src);
      this.setData({ imgSrc: s, originalSrc: s });
    }
    if (q && q.bookId) this.setData({ bookId: q.bookId });
    const sys = wx.getSystemInfoSync();
    const cw = sys.windowWidth;
    this.setData({ canvasW: cw, canvasH: Math.round(cw * 4 / 3) });
    setTimeout(() => this.setData({ showHintToast: false }), 1800);
  },

  switchPage(e) {
    const i = e.currentTarget.dataset.i;
    if (i === this.data.currentPageIdx) return;
    // 保存当前页的 rects
    const cache = { ...this.data.multiPageRects, [this.data.currentPageIdx]: this.data.rects };
    this.setData({
      currentPageIdx: i,
      imgSrc: this.data.multiPages[i],
      originalSrc: this.data.multiPages[i],
      rects: cache[i] || [],
      multiPageRects: cache
    });
  },

  back() { wx.navigateBack(); },
  setMode(e) {
    const m = e.currentTarget.dataset.m;
    this.setData({ mode: m, curRect: null, curStroke: null });
  },
  // 原图 / 去手迹 切换: 首次点会上传并调云函数 eraseHandwriting,
  // 拿到擦除后的图缓存到 erasedSrc, 下次点仅本地切换
  async toggleOriginal() {
    // 已有缓存 → 本地切换
    if (this.data.erasedSrc) {
      const showOrig = this.data.imgSrc === this.data.originalSrc;
      this.setData({
        imgSrc: showOrig ? this.data.erasedSrc : this.data.originalSrc,
        showOriginal: !showOrig
      });
      return;
    }
    // 首次: 调后端
    if (!this.data.originalSrc) return;
    wx.showLoading({ title: '上传中...', mask: true });
    try {
      const fileID = await C.uploadImage(this.data.originalSrc, 'erase');
      wx.showLoading({ title: '擦除中...', mask: true });
      const r = await C.call('eraseHandwriting', { fileID });
      wx.hideLoading();
      const ok = r && r.result && r.result.ok;
      const pending = r && r.result && r.result.pending;
      if (!ok) {
        wx.showToast({
          title: pending ? '去手迹功能开发中' : ((r && r.result && r.result.msg) || '擦除失败'),
          icon: 'none', duration: 2000
        });
        return;
      }
      const dl = await wx.cloud.downloadFile({ fileID: r.result.erasedFileID });
      this.setData({
        erasedSrc: dl.tempFilePath,
        imgSrc: dl.tempFilePath,
        showOriginal: false
      });
    } catch (e) {
      wx.hideLoading();
      wx.showToast({ title: '去手迹功能开发中', icon: 'none', duration: 2000 });
    }
  },

  // 旋转
  rotate() {
    const r = (this.data.rotation + 90) % 360;
    this.setData({ rotation: r, rects: [], annotations: [], crop: null });
  },

  // 打印版 ↔ 原图: Canvas 本地增强 (灰度 + 提高对比度)
  setPrintOn()  { if (!this.data.printMode) this.togglePrint(); },
  setPrintOff() { if (this.data.printMode)  this.togglePrint(); },

  // 「打印版」= 去手迹 (优先后端真擦除, 失败回退本地灰度增强)
  async togglePrint() {
    if (this.data.printMode) {
      this.setData({ printMode: false, imgSrc: this.data.originalSrc });
      return;
    }
    if (this.data.printSrc) {
      this.setData({ printMode: true, imgSrc: this.data.printSrc });
      return;
    }
    if (!this.data.originalSrc) return;
    wx.showLoading({ title: '去手迹中...', mask: true });
    // 1. 先试后端 eraseHandwriting
    try {
      const fileID = await C.uploadImage(this.data.originalSrc, 'erase');
      const r = await C.call('eraseHandwriting', { fileID });
      if (r && r.ok && (r.erasedURL || r.tempURL)) {
        const src = r.erasedURL || r.tempURL;
        wx.hideLoading();
        this.setData({ printMode: true, printSrc: src, imgSrc: src });
        return;
      }
      // pending / 失败 → 静默回退本地版
    } catch (e) {
      // 云函数不存在 / 超时 → 静默回退
    }
    // 2. 本地 Canvas 灰度+对比度增强 (扫描件观感)
    try {
      const src = await this._renderPrintVersion(this.data.originalSrc);
      wx.hideLoading();
      this.setData({ printMode: true, printSrc: src, imgSrc: src });
    } catch (e) {
      wx.hideLoading();
      wx.showToast({ title: '打印版生成失败', icon: 'none' });
    }
  },

  _renderPrintVersion(src) {
    return new Promise((resolve, reject) => {
      wx.getImageInfo({
        src,
        success: (info) => {
          const W = Math.min(info.width, 1600);
          const H = Math.round(info.height * W / info.width);
          try {
            const canvas = wx.createOffscreenCanvas({ type: '2d', width: W, height: H });
            const ctx = canvas.getContext('2d');
            const img = canvas.createImage();
            img.onload = () => {
              ctx.drawImage(img, 0, 0, W, H);
              const imgData = ctx.getImageData(0, 0, W, H);
              const d = imgData.data;
              const Cn = 1.5, B = -20;
              for (let i = 0; i < d.length; i += 4) {
                const g = 0.299 * d[i] + 0.587 * d[i+1] + 0.114 * d[i+2];
                let v = (g - 128) * Cn + 128 + B;
                v = v < 0 ? 0 : v > 255 ? 255 : v;
                d[i] = d[i+1] = d[i+2] = v;
              }
              ctx.putImageData(imgData, 0, 0);
              wx.canvasToTempFilePath({
                canvas, x: 0, y: 0, width: W, height: H,
                destWidth: W, destHeight: H, fileType: 'jpg', quality: 0.9,
                success: (r) => resolve(r.tempFilePath),
                fail: reject
              });
            };
            img.onerror = reject;
            img.src = src;
          } catch (e) {
            reject(e);
          }
        },
        fail: reject
      });
    });
  },
  reset() {
    this.setData({
      imgSrc: this.data.originalSrc,
      rotation: 0, rects: [], annotations: [], crop: null
    });
  },

  // 裁剪应用：在 canvas 上重绘并导出新图路径
  applyCrop() {
    if (!this.data.crop) { wx.showToast({ title: '请先拖动选区裁剪', icon: 'none' }); return; }
    const c = this.data.crop;
    const cw = this.data.canvasW;
    const ch = this.data.canvasH;
    const scaleX = this.data.imgW / cw;
    const scaleY = this.data.imgH / ch;
    const sx = Math.max(0, c.x * scaleX);
    const sy = Math.max(0, c.y * scaleY);
    const sw = Math.min(this.data.imgW - sx, c.w * scaleX);
    const sh = Math.min(this.data.imgH - sy, c.h * scaleY);
    wx.showLoading({ title: '裁剪中...' });
    const query = wx.createSelectorQuery();
    query.select('#export-canvas').fields({ node: true, size: true }).exec((res) => {
      const canvas = res[0].node;
      const ctx = canvas.getContext('2d');
      canvas.width = sw; canvas.height = sh;
      const img = canvas.createImage();
      img.onload = () => {
        ctx.drawImage(img, sx, sy, sw, sh, 0, 0, sw, sh);
        wx.canvasToTempFilePath({
          canvas, x: 0, y: 0, width: sw, height: sh, destWidth: sw, destHeight: sh,
          success: (r) => {
            wx.hideLoading();
            this.setData({
              imgSrc: r.tempFilePath,
              crop: null, mode: 'select',
              imgW: sw, imgH: sh
            });
          },
          fail: () => { wx.hideLoading(); wx.showToast({ title: '裁剪失败', icon: 'none' }); }
        });
      };
      img.src = this.data.imgSrc;
    });
  },

  onImgLoad(e) {
    const { width, height } = e.detail;
    const cw = this.data.canvasW;
    const ch = Math.round(cw * height / width);
    this.setData({ imgW: width, imgH: height, canvasH: ch });
  },

  // 触摸逻辑 (根据 mode 走不同分支)
  tStart(e) {
    const t = e.touches[0];
    if (this.data.mode === 'annotate') {
      this.setData({
        drawing: true,
        curStroke: { type: 'pen', points: [[t.x, t.y]] }
      });
      return;
    }
    // select / crop 都是画矩形
    this.setData({
      drawing: true,
      startX: t.x, startY: t.y,
      curRect: { x: t.x, y: t.y, w: 0, h: 0 }
    });
  },
  tMove(e) {
    if (!this.data.drawing) return;
    const t = e.touches[0];
    if (this.data.mode === 'annotate') {
      const s = { ...this.data.curStroke, points: [...this.data.curStroke.points, [t.x, t.y]] };
      this.setData({ curStroke: s });
      return;
    }
    const x = Math.min(this.data.startX, t.x);
    const y = Math.min(this.data.startY, t.y);
    const w = Math.abs(t.x - this.data.startX);
    const h = Math.abs(t.y - this.data.startY);
    this.setData({ curRect: { x, y, w, h } });
  },
  tEnd() {
    if (this.data.mode === 'annotate') {
      const s = this.data.curStroke;
      if (s && s.points && s.points.length > 2) {
        this.setData({
          annotations: [...this.data.annotations, s],
          curStroke: null, drawing: false
        });
      } else {
        this.setData({ curStroke: null, drawing: false });
      }
      return;
    }
    const r = this.data.curRect;
    this.setData({ drawing: false, curRect: null });
    if (!r || r.w < 24 || r.h < 24) return;
    if (this.data.mode === 'crop') {
      this.setData({ crop: r });
    } else {
      const rects = [...this.data.rects, { ...r, label: '' }];
      this.setData({ rects });
    }
  },

  delRect(e) {
    const i = e.currentTarget.dataset.i;
    const rects = this.data.rects.filter((_, idx) => idx !== i);
    this.setData({ rects });
  },
  undoAnnotate() {
    const a = [...this.data.annotations];
    a.pop();
    this.setData({ annotations: a });
  },

  addMore() { wx.navigateBack(); },

  // strokes 转 SVG path d 属性
  strokeD(stroke) {
    if (!stroke || !stroke.points.length) return '';
    return stroke.points.map((p, i) => (i ? 'L' : 'M') + p[0] + ' ' + p[1]).join(' ');
  },

  next() {
    if (!this.data.rects.length) {
      wx.showToast({ title: '请先框选错题', icon: 'none' });
      return;
    }
    // 贴视频: 不弹标签弹窗, 直接开 subject-picker
    this.setData({ showPicker: true });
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
      const gradeStr = normalizeGrade(grade + (term ? term : ''));
      const ids = [];
      const bookId = (this.data.bookId === 'all') ? '' : (this.data.bookId || '');
      for (const r of this.data.rects) {
        const rsp = await C.call('addWrong', {
          bookId,
          subject,
          grade: gradeStr,
          imageFileID: fileID,
          title: this.data.labelText || '',
          source: '框选',
          rect: r
        });
        if (rsp && rsp.id) ids.push(rsp.id);
      }
      // 同步 books.count (最多后台跳个云函数, 不阻塞)
      if (bookId) {
        C.call('bookOps', { op: 'syncCount', id: bookId }).catch(() => {});
      } else {
        // 未指定本子时 → 按「<科目><年级>错题试卷」ensure 一个 (贴视频)
        try {
          const bookName = `${subject}${gradeStr}错题试卷`;
          const cr = await C.call('bookOps', { op: 'add', name: bookName, subjects: [subject] });
          if (cr && (cr._id || cr.id)) {
            bookId = cr._id || cr.id;
            // 把这一批 wrongs 补写 bookId
            for (const id of ids) {
              try { await C.call('updateWrong', { id, patch: { bookId } }); } catch (e) {}
            }
            C.call('bookOps', { op: 'syncCount', id: bookId }).catch(() => {});
          }
        } catch (e) { /* 静默 */ }
      }
      wx.hideLoading();
      // 后台异步 OCR (不阻塞跳转)
      this.bgOcr(fileID, ids);
      // 贴视频: 保存后直接跳 book 详情页 (不走 success 过渡页)
      if (bookId) {
        const bookName = `${subject}${gradeStr}错题试卷`;
        wx.redirectTo({
          url: `/pages/book/book?id=${bookId}&name=${encodeURIComponent(bookName)}&subject=${encodeURIComponent(subject)}`
        });
      } else {
        const q = `?count=${this.data.rects.length}&bookId=all&subject=${encodeURIComponent(subject)}&grade=${encodeURIComponent(gradeStr)}`;
        wx.redirectTo({ url: '/pages/success/success' + q });
      }
    } catch (err) {
      wx.hideLoading();
      // 本地降级
      const list = wx.getStorageSync('wrongList') || [];
      this.data.rects.forEach((r, i) => {
        list.unshift({
          id: 'w' + Date.now() + '-' + i,
          subject, grade: normalizeGrade(grade + (term ? term : '')),
          tempPath: this.data.imgSrc,
          title: this.data.labelText,
          createdAt: new Date().toLocaleString()
        });
      });
      wx.setStorageSync('wrongList', list.slice(0, 500));  // 限 500 防爆缓存
      const q = `?count=${this.data.rects.length}&bookId=all&subject=${encodeURIComponent(subject)}&grade=${encodeURIComponent(normalizeGrade(grade + (term ? term : '')))}`;
      wx.redirectTo({ url: '/pages/success/success' + q });
    }
  },

  async bgOcr(fileID, ids) {
    if (!fileID || !ids.length) return;
    try {
      const r = await C.call('ocrImage', { fileID });
      if (!r || !r.ok || !r.text) return;
      // 所有本次新增错题共享这一张图的 OCR 结果
      for (const id of ids) {
        try { await C.call('updateWrong', { id, patch: { ocrText: r.text } }); } catch (e) {}
      }
    } catch (e) { /* OCR 失败不影响正常使用 */ }
  },

  // === 「导出」菜单 ===
  openExport() { this.setData({ showExportSheet: true }); },
  closeExport() { this.setData({ showExportSheet: false }); },

  exportPdf() {
    this.setData({ showExportSheet: false });
    wx.showModal({ title: 'PDF 分享', content: '请到错题本选错题后生成 PDF', showCancel: false });
  },

  exportSave() {
    this.setData({ showExportSheet: false });
    if (!this.data.imgSrc) { wx.showToast({ title: '没有图片', icon: 'none' }); return; }
    wx.saveImageToPhotosAlbum({
      filePath: this.data.imgSrc,
      success: () => wx.showToast({ title: '已保存到相册' }),
      fail: (e) => {
        if (e.errMsg && e.errMsg.includes('auth deny')) {
          wx.showModal({ title: '需要权限', content: '请允许保存到相册', showCancel: false });
        } else { wx.showToast({ title: '取消', icon: 'none' }); }
      }
    });
  },

  exportCollect() {
    this.setData({ showExportSheet: false, mode: 'select' });
    wx.showToast({ title: '请在图上拖框选错题', icon: 'none' });
  },

  exportPrint() {
    this.setData({ showExportSheet: false });
    wx.showModal({ title: '打印', content: '请先保存到相册, 用手机连打印机打印', showCancel: false });
  },

  exportMail() {
    this.setData({ showExportSheet: false });
    wx.showToast({ title: '邮箱发送开发中', icon: 'none' });
  }
});
