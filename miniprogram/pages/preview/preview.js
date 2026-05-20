const C = require('../../utils/cloud.js');
const { normalizeGradeMeta, gradeStem } = require('../../utils/grade.js');
const G = require('../../utils/user-grade.js');

Page({
  data: {
    imgSrc: '',
    originalSrc: '',  // 保留原图以便重置
    erasedSrc: '',    // 去手迹后的图 (缓存，避免重复调云函数)
    imgW: 0, imgH: 0,
    canvasW: 0, canvasH: 0,
    rotation: 0,      // 0/90/180/270
    mode: 'crop',     // crop | editor | select | annotate
    flow: 'wrong',
    rects: [],        // 选区
    pendingRect: null,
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
    pickerSubject: '',
    pickerGrade: '',
    pickerTerm: '',
    bookId: '',
    showExportCanvas: false,
    multiPages: [],
    currentPageIdx: 0,
    isMulti: false,
    multiPageRects: {},
    printMode: false,
    printSrc: '',
    firstCropDone: false,
    cropReturnMode: ''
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
    if (q && q.flow) this.setData({ flow: q.flow });
    // 初始化 picker：有 bookId 优先拿 book 的 subject/grade/term，否则用全局年级
    this.initPickerDefaults(q && q.bookId);
    const sys = wx.getSystemInfoSync();
    const sideGap = Math.round(sys.windowWidth * 48 / 750);
    const cw = sys.windowWidth - sideGap;
    this.setData({ canvasW: cw, canvasH: Math.round(cw * 4 / 3) });
    setTimeout(() => this.setData({ showHintToast: false }), 1800);
  },

  switchPage(e) {
    const i = Number(e.currentTarget.dataset.i);
    if (!Number.isInteger(i)) return;
    if (i === this.data.currentPageIdx) return;
    // 保存当前页编辑态，避免多页切换丢失未保存的框选/标注
    const cache = {
      ...this.data.multiPageRects,
      [this.data.currentPageIdx]: {
        rects: this.data.rects,
        pendingRect: this.data.pendingRect,
        pendingIsFull: this.data.pendingIsFull,
        annotations: this.data.annotations,
        crop: this.data.crop,
        printMode: this.data.printMode,
        erasedSrc: this.data.erasedSrc,
        printSrc: this.data.printSrc
      }
    };
    const saved = cache[i] || {};
    const savedRects = Array.isArray(saved) ? saved : (saved.rects || []);
    this.setData({
      currentPageIdx: i,
      imgSrc: this.data.multiPages[i],
      originalSrc: this.data.multiPages[i],
      rects: savedRects,
      pendingRect: saved.pendingRect || null,
      pendingIsFull: !!saved.pendingIsFull,
      annotations: saved.annotations || [],
      crop: saved.crop || null,
      printMode: !!saved.printMode,
      erasedSrc: saved.erasedSrc || '',
      printSrc: saved.printSrc || '',
      multiPageRects: cache
    });
  },

  back() { wx.navigateBack(); },
  setMode(e) {
    const m = e.currentTarget.dataset.m;
    if (m === 'crop') {
      // 直接调原生图片编辑器,完成后回到 editor 模式
      this.openNativeCrop({ returnMode: 'editor' });
      return;
    }
    this.setData({ mode: m, cropReturnMode: '', curRect: null, curStroke: null });
  },
  finishCrop() {
    if (this.data.crop) {
      this.applyCrop();
      return;
    }
    this.completeCropFlow();
  },
  completeCropFlow() {
    if (this.data.firstCropDone && this.data.cropReturnMode) {
      this.setData({ mode: this.data.cropReturnMode, cropReturnMode: '' });
      return;
    }
    const mode = this.data.flow === 'erase' ? 'editor' : 'select';
    this.setData({
      mode,
      firstCropDone: true,
      cropReturnMode: '',
      printMode: true
    });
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
      const ok = r && r.ok;
      const pending = r && r.pending;
      if (!ok) {
        wx.showToast({
          title: pending ? '去手迹功能开发中' : ((r && r.msg) || '擦除失败'),
          icon: 'none', duration: 2000
        });
        return;
      }
      const dl = await wx.cloud.downloadFile({ fileID: r.erasedFileID });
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

  // 旋转：用离屏 Canvas 真正旋转图片数据，避免 CSS rotate 导致后续裁剪坐标系错乱
  async rotate() {
    wx.showLoading({ title: '旋转中...', mask: true });
    try {
      const r = await this._rotateImage(this.data.originalSrc);
      this.setData({
        imgSrc: r.tempFilePath,
        originalSrc: r.tempFilePath,
        rotation: 0,
        rects: [],
        annotations: [],
        crop: null,
        erasedSrc: '',
        printSrc: ''
      });
    } catch (e) {
      wx.showToast({ title: '旋转失败', icon: 'none' });
    } finally {
      wx.hideLoading();
    }
  },

  _rotateImage(src) {
    return new Promise((resolve, reject) => {
      wx.getImageInfo({
        src,
        success: (info) => {
          const W = info.width;
          const H = info.height;
          const maxSide = 2400;
          const scale = Math.min(1, maxSide / Math.max(W, H));
          const sW = Math.round(W * scale);
          const sH = Math.round(H * scale);
          // 顺时针 90°：新画布宽高互换
          const canvasW = sH;
          const canvasH = sW;
          try {
            const canvas = wx.createOffscreenCanvas({ type: '2d', width: canvasW, height: canvasH });
            const ctx = canvas.getContext('2d');
            const img = canvas.createImage();
            img.onload = () => {
              ctx.translate(canvasW, 0);
              ctx.rotate(Math.PI / 2);
              ctx.drawImage(img, 0, 0, sW, sH);
              wx.canvasToTempFilePath({
                canvas, x: 0, y: 0, width: canvasW, height: canvasH,
                destWidth: canvasW, destHeight: canvasH, fileType: 'jpg', quality: 0.92,
                success: (r) => resolve({ tempFilePath: r.tempFilePath }),
                fail: reject
              });
            };
            img.onerror = reject;
            img.src = src;
          } catch (e) { reject(e); }
        },
        fail: reject
      });
    });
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
      rotation: 0, rects: [], annotations: [], crop: null,
      erasedSrc: '', printSrc: '', printMode: false
    });
  },

  // 裁剪应用：在 canvas 上重绘并导出新图路径
  applyCrop() {
    if (!this.data.crop) { wx.showToast({ title: '请先拖动选区裁剪', icon: 'none' }); return; }
    const c = this.data.crop;
    const cw = this.data.canvasW;
    const ch = this.data.canvasH;
    if (!cw || !ch || !this.data.imgW || !this.data.imgH) {
      wx.showToast({ title: '图片尺寸异常，请重试', icon: 'none' });
      return;
    }
    const scaleX = this.data.imgW / cw;
    const scaleY = this.data.imgH / ch;
    const sx = Math.max(0, c.x * scaleX);
    const sy = Math.max(0, c.y * scaleY);
    const sw = Math.min(this.data.imgW - sx, c.w * scaleX);
    const sh = Math.min(this.data.imgH - sy, c.h * scaleY);
    if (!sw || !sh || sw <= 0 || sh <= 0) {
      wx.showToast({ title: '裁剪区域无效', icon: 'none' });
      return;
    }
    // 限制输出尺寸,防止大图导致内存崩溃 / 让 canvas 处理更快
    const maxOutput = 2000;
    const outputScale = Math.min(1, maxOutput / Math.max(sw, sh));
    const destW = Math.round(sw * outputScale);
    const destH = Math.round(sh * outputScale);
    wx.showLoading({ title: '裁剪中...', mask: true });
    this.setData({ showExportCanvas: true }, () => {
      const query = wx.createSelectorQuery();
      query.select('#export-canvas').fields({ node: true, size: true }).exec((res) => {
      if (!res || !res[0] || !res[0].node) {
        wx.hideLoading();
        this.setData({ showExportCanvas: false });
        wx.showToast({ title: '裁剪失败', icon: 'none' });
        return;
      }
      const canvas = res[0].node;
      const ctx = canvas.getContext('2d');
      canvas.width = destW; canvas.height = destH;
      const img = canvas.createImage();
      img.onload = () => {
        ctx.drawImage(img, sx, sy, sw, sh, 0, 0, destW, destH);
        wx.canvasToTempFilePath({
          canvas, x: 0, y: 0, width: destW, height: destH, destWidth: destW, destHeight: destH,
          fileType: 'jpg', quality: 0.92,
          success: (r) => {
            wx.hideLoading();
            this.setData({ showExportCanvas: false });
            this.setData({
              imgSrc: r.tempFilePath,
              originalSrc: r.tempFilePath,
              crop: null,
              imgW: destW, imgH: destH
            });
            this.completeCropFlow();
          },
          fail: () => {
            wx.hideLoading();
            this.setData({ showExportCanvas: false });
            wx.showToast({ title: '裁剪失败', icon: 'none' });
          }
        });
      };
      img.onerror = () => {
        wx.hideLoading();
        this.setData({ showExportCanvas: false });
        wx.showToast({ title: '图片加载失败', icon: 'none' });
      };
      img.src = this.data.imgSrc;
      });
    });
  },

  onImgLoad(e) {
    const { width, height } = e.detail;
    if (!width || !height) {
      wx.showToast({ title: '图片尺寸异常', icon: 'none' });
      return;
    }
    const cw = this.data.canvasW;
    const ch = Math.round(cw * height / width);
    const patch = { imgW: width, imgH: height, canvasH: ch };
    // 微信原生剪裁后,整张图就是错题 → 自动塞一个铺满 canvas 的 pendingRect,
    // 让 label-dock 立刻出现,跳过手动框选
    if (this._autoFullRect) {
      patch.pendingRect = { x: 0, y: 0, w: cw, h: ch, label: '' };
      patch.pendingIsFull = true;
      this._autoFullRect = false;
    }
    this.setData(patch);
    // 首次进入裁剪模式 → 直接弹微信原生图片编辑器(crop / 旋转)
    if (this.data.mode === 'crop' && !this.data.firstCropDone && !this._editorOpened) {
      this._editorOpened = true;
      this.openNativeCrop({ returnMode: this.data.flow === 'erase' ? 'editor' : 'select' });
    }
  },

  onImgError() {
    wx.showToast({ title: '图片加载失败', icon: 'none' });
  },

  // 微信原生图片编辑器:长方形边框 + 4 角拖动 + 旋转,体验和微信聊天里编辑图片一致
  openNativeCrop({ returnMode } = {}) {
    const advance = (newSrc) => {
      const patch = { firstCropDone: true, printMode: true, cropReturnMode: '' };
      if (newSrc) { patch.imgSrc = newSrc; patch.originalSrc = newSrc; patch.erasedSrc = ''; patch.printSrc = ''; }
      if (returnMode) patch.mode = returnMode;
      // 错题流程下,微信剪裁完成 → 整张图当一个错题,跳过框选,直接进入"标签+下一步"
      if (returnMode === 'select') this._autoFullRect = true;
      this.setData(patch);
    };
    if (typeof wx.editImage !== 'function') {
      // 老版本基础库兜底:不弹编辑器,直接进入下一步
      wx.showToast({ title: '当前微信版本太旧,跳过裁剪', icon: 'none' });
      advance();
      return;
    }
    // 跨页模式:逐张走微信原生编辑器
    if (this.data.isMulti && this.data.multiPages && this.data.multiPages.length > 1) {
      this._editMultiPages(returnMode);
      return;
    }
    wx.editImage({
      src: this.data.imgSrc,
      success: (res) => advance(res && res.tempFilePath),
      fail: () => advance()   // 用户点取消 / 系统不支持 → 用原图继续
    });
  },

  // 多页:对 multiPages 中每一张都弹一次微信原生图片编辑器,完成后整体进入下一步
  async _editMultiPages(returnMode) {
    const pages = this.data.multiPages.slice();
    const edited = [];
    for (let i = 0; i < pages.length; i++) {
      // 先 toast 告诉用户当前在编辑第几张,免得糊涂
      wx.showToast({ title: `第 ${i + 1}/${pages.length} 张`, icon: 'none', duration: 600 });
      await new Promise(r => setTimeout(r, 650));
      try {
        const res = await new Promise((resolve, reject) => {
          wx.editImage({
            src: pages[i],
            success: resolve,
            fail: reject
          });
        });
        edited.push((res && res.tempFilePath) || pages[i]);
      } catch (e) {
        // 用户在某一张点了取消 → 保留原图,不影响其他页
        edited.push(pages[i]);
      }
    }
    const firstSrc = edited[0];
    const patch = {
      multiPages: edited,
      imgSrc: firstSrc,
      originalSrc: firstSrc,
      currentPageIdx: 0,
      firstCropDone: true,
      printMode: true,
      cropReturnMode: '',
      erasedSrc: '',
      printSrc: ''
    };
    if (returnMode) patch.mode = returnMode;
    if (returnMode === 'select') this._autoFullRect = true;
    this.setData(patch);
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
    if (this.data.mode !== 'crop' && this.data.mode !== 'select') return;
    // crop 和 select 统一逻辑:手指落点 → 开始画矩形,松开生效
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
      // 用户手动框选了一个真实区域 → 取消"整图作为单题"标志
      this.setData({ pendingRect: { ...r, label: '' }, labelText: '', pendingIsFull: false });
    }
  },

  delRect(e) {
    const i = Number(e.currentTarget.dataset.i);
    if (!Number.isInteger(i)) return;
    const rects = this.data.rects.filter((_, idx) => idx !== i);
    this.setData({ rects });
  },
  undoAnnotate() {
    const a = [...this.data.annotations];
    a.pop();
    this.setData({ annotations: a });
  },

  addMore() {
    this.setData({ pendingRect: null, labelText: '' });
  },

  // 框 + 标签 一次成型:写入 rects 后立即弹科目选择器开始保存
  commitAndSave() {
    if (!this.data.pendingRect) return;
    const rects = [
      ...this.data.rects,
      { ...this.data.pendingRect, label: this.data.labelText || '' }
    ];
    this.setData({ rects, pendingRect: null, labelText: '' }, () => {
      this.setData({ showPicker: true });
    });
  },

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
    this.setData({ showPicker: true });
  },

  onLabel(e) { this.setData({ labelText: e.detail.value }); },
  commitPendingRect() {
    if (!this.data.pendingRect) return;
    const rects = [...this.data.rects, { ...this.data.pendingRect, label: this.data.labelText || '' }];
    this.setData({ rects, pendingRect: null, labelText: '' });
  },
  editRect(e) {
    const i = Number(e.currentTarget.dataset.i);
    if (!Number.isInteger(i)) return;
    const rect = this.data.rects[i];
    if (!rect) return;
    const rects = this.data.rects.filter((_, idx) => idx !== i);
    this.setData({
      rects,
      pendingRect: { ...rect },
      labelText: rect.label || ''
    });
  },
  cancelLabel() { this.setData({ showLabelInput: false, labelText: '' }); },
  confirmLabel() {
    this.setData({ showLabelInput: false, showPicker: true });
  },

  closePicker() { this.setData({ showPicker: false }); },

  // 拉 book 默认值注入 picker 初值；无 bookId 或查询失败时走全局年级兑底
  async initPickerDefaults(bookId) {
    let subject = '', grade = '', term = '';
    if (bookId && bookId !== 'all') {
      try {
        await C.ready();
        const r = await C.db().collection('books').doc(bookId).get();
        const b = r && r.data;
        if (b) {
          subject = b.subject || '';
          // book.grade 是已规范化的 "七年级上" 这种；picker 需要拆回 stem + term
          grade = b.gradeBase || gradeStem(b.grade || '');
          term = b.term || '';
        }
      } catch (e) { /* 静默 */ }
    }
    if (!grade) {
      const g = G.getGrade();
      // g 可能是 '七年级 上学期' / '大二' / '不限年级'
      if (g && g !== '不限年级' && g !== '全部') {
        const parts = String(g).replace(/\s+/g, ' ').trim().split(' ');
        grade = parts[0] || '';
        term = parts[1] || '';
      }
    }
    this.setData({
      pickerSubject: subject || this.data.pickerSubject || '',
      pickerGrade: grade || this.data.pickerGrade || '',
      pickerTerm: term || this.data.pickerTerm || ''
    });
  },

  async onPicked(e) {
    if (this._isSaving) return;
    this._isSaving = true;
    const { subject, grade, term } = e.detail;
    this.setData({ showPicker: false, pickerSubject: subject, pickerGrade: grade, pickerTerm: term });
    wx.showLoading({ title: '保存中...' });

    try {
      const gradeMeta = normalizeGradeMeta(grade, term);
      const gradeStr = gradeMeta.grade;
      const ids = [];
      let bookId = (this.data.bookId === 'all') ? '' : (this.data.bookId || '');
      // 多页:每张图各上传一次,每张图作为一个独立错题(共享标签);单图:走原 rects 循环
      const pages = (this.data.isMulti && this.data.multiPages && this.data.multiPages.length > 1)
        ? this.data.multiPages
        : null;
      let fileID = '';
      if (pages) {
        const sharedLabel = (this.data.rects[0] && this.data.rects[0].label) || '';
        for (let i = 0; i < pages.length; i++) {
          const fid = await C.uploadImage(pages[i], 'wrong');
          if (!fileID) fileID = fid;
          const rsp = await C.call('addWrong', {
            bookId,
            subject,
            grade: gradeStr,
            gradeBase: gradeMeta.gradeBase,
            term: gradeMeta.term,
            imageFileID: fid,
            title: sharedLabel ? (pages.length > 1 ? `${sharedLabel}(${i + 1}/${pages.length})` : sharedLabel) : '',
            source: '跨页',
            rect: { x: 0, y: 0, w: 0, h: 0 }
          });
          if (rsp && rsp.id) ids.push(rsp.id);
        }
      } else {
        fileID = await C.uploadImage(this.data.imgSrc, 'wrong');
        for (const r of this.data.rects) {
          const rsp = await C.call('addWrong', {
            bookId,
            subject,
            grade: gradeStr,
            gradeBase: gradeMeta.gradeBase,
            term: gradeMeta.term,
            imageFileID: fileID,
            title: r.label || '',
            source: '框选',
            rect: r
          });
          if (rsp && rsp.id) ids.push(rsp.id);
        }
      }
      // 同步 books.count (最多后台跳个云函数, 不阻塞)
      if (bookId) {
        C.call('bookOps', { op: 'syncCount', id: bookId }).catch(() => {});
      } else {
        // 未指定本子时 → 按「<科目><年级>错题试卷」ensure 一个 (贴视频)
        try {
          const bookName = `${subject}${gradeStr}错题试卷`;
          const cr = await C.call('bookOps', {
            op: 'add',
            name: bookName,
            subject,
            subjects: [subject],
            grade: gradeStr,
            gradeBase: gradeMeta.gradeBase,
            term: gradeMeta.term
          });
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
      // 本地降级 —— 多页时把每页都存进去
      const list = wx.getStorageSync('wrongList') || [];
      const gradeMeta2 = normalizeGradeMeta(grade, term);
      const gradeStr2 = gradeMeta2.grade;
      const pages = (this.data.isMulti && this.data.multiPages && this.data.multiPages.length > 1)
        ? this.data.multiPages
        : null;
      if (pages) {
        const sharedLabel = (this.data.rects[0] && this.data.rects[0].label) || '';
        pages.forEach((src, i) => {
          list.unshift({
            id: 'w' + Date.now() + '-p' + i,
            subject, grade: gradeStr2,
            gradeBase: gradeMeta2.gradeBase,
            term: gradeMeta2.term,
            tempPath: src,
            title: sharedLabel ? `${sharedLabel}(${i + 1}/${pages.length})` : '',
            createdAt: new Date().toLocaleString()
          });
        });
      } else {
        this.data.rects.forEach((r, i) => {
          list.unshift({
            id: 'w' + Date.now() + '-' + i,
            subject, grade: gradeStr2,
            gradeBase: gradeMeta2.gradeBase,
            term: gradeMeta2.term,
            tempPath: this.data.imgSrc,
            title: r.label || '',
            createdAt: new Date().toLocaleString()
          });
        });
      }
      wx.setStorageSync('wrongList', list.slice(0, 500));
      const savedCount = pages ? pages.length : this.data.rects.length;
      const q = `?count=${savedCount}&bookId=all&subject=${encodeURIComponent(subject)}&grade=${encodeURIComponent(gradeStr2)}`;
      wx.redirectTo({ url: '/pages/success/success' + q });
    } finally {
      this._isSaving = false;
    }
  },

  async bgOcr(fileID, ids) {
    if (!fileID || !ids.length) return;
    try {
      const r = await C.call('ocrImage', { fileID });
      if (!r || !r.ok || !r.text) return;
      // 一次 RPC 把 OCR 结果批量写到本次新增的所有错题
      try {
        await C.call('updateWrongMany', { ids, patch: { ocrText: r.text } });
      } catch (e) {
        // 老部署没 updateWrongMany 时退回串行逻辑
        for (const id of ids) {
          try { await C.call('updateWrong', { id, patch: { ocrText: r.text } }); } catch (_) {}
        }
      }
    } catch (e) { /* OCR 失败不影响正常使用 */ }
  },

  // === 「导出」菜单 ===
  openExport() { this.setData({ showExportSheet: true }); },
  closeExport() { this.setData({ showExportSheet: false }); },

  exportPdf() {
    this.setData({ showExportSheet: false });
    wx.showModal({
      title: '生成 PDF',
      content: '前往「组卷」选错题后，可一键生成 PDF 并分享',
      confirmText: '去组卷',
      cancelText: '取消',
      success: (r) => { if (r.confirm) wx.switchTab({ url: '/pages/home/home' }); }
    });
  },

  exportSave() {
    this.setData({ showExportSheet: false });
    if (!this.data.imgSrc) { wx.showToast({ title: '没有图片', icon: 'none' }); return; }
    // J3: 保存前先加水印 (失败不阻断，退化原图)
    const Wm = require('../../utils/watermark.js');
    wx.showLoading({ title: '添加水印中', mask: true });
    Wm.addWatermark(this.data.imgSrc).then(out => {
      wx.hideLoading();
      wx.saveImageToPhotosAlbum({
        filePath: out,
        success: () => wx.showToast({ title: '已保存到相册' }),
        fail: (e) => {
          const msg = e && e.errMsg || '';
          if (msg.includes('auth deny') || msg.includes('authorize')) {
            wx.showModal({ title: '需要权限', content: '请允许保存到相册', showCancel: false });
          } else if (msg.includes('cancel')) {
            wx.showToast({ title: '已取消', icon: 'none' });
          } else { wx.showToast({ title: '保存失败', icon: 'none' }); }
        }
      });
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

});
