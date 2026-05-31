const C = require('../../utils/cloud.js');
const { normalizeGradeMeta, gradeStem } = require('../../utils/grade.js');
const G = require('../../utils/grade-state.js');
const { friendly } = require('../../utils/err-msg.js');
const H = require('./helpers/rect.js');
const GT = require('./helpers/grade-text.js');
// eslint-disable-next-line no-unused-vars
const PR = require('./helpers/print-render.js');
const SP = require('./helpers/save-pipeline.js');
const CC = require('./helpers/crop-canvas.js');
const FL = require('./helpers/flow.js');
const EM = require('./helpers/export-menu.js');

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
    wx.showLoading({ title: '正在打开...', mask: true });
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

  onUnload() {
    // 兑底: 页面退出时如有残留 loading 一并关掉
    wx.hideLoading();
  },

  switchPage(e) {
    const i = Number(e.currentTarget.dataset.i);
    if (!Number.isInteger(i)) return;
    if (i === this.data.currentPageIdx) return;
    // 保存当前页编辑态，避免多页切换丢失未保存的框选/标注
    const cache = {
      ...this.data.multiPageRects,
      [this.data.currentPageIdx]: H.snapshotPageState(this.data)
    };
    this.setData({
      currentPageIdx: i,
      ...H.restorePageState(cache[i], this.data.multiPages[i]),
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
    // 标注(自由涂鸦)使用率埋点：本地累计，供后续判断该功能是否值得保留
    if (m === 'annotate') this._trackAnnotateUse();
  },
  _trackAnnotateUse() {
    try {
      const KEY = '__annotate_usage';
      const cur = wx.getStorageSync(KEY) || {};
      wx.setStorageSync(KEY, { count: (cur.count || 0) + 1, lastAt: Date.now() });
    } catch (e) { /* 埋点失败不影响功能 */ }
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
    this.setData({
      mode: 'select',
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
    // U11: 去手迹/擦除未上线，统一提示
    wx.showModal({
      title: '功能开发中',
      content: '扫码批改正在测试，预计下个版本上线',
      showCancel: false
    });
  },

  // 旋转：用离屏 Canvas 真正旋转图片数据，避免 CSS rotate 导致后续裁剪坐标系错乱
  async rotate() {
    if (this.data.rects.length > 0 || this.data.annotations.length > 0) {
      const ok = await FL.confirm({
        title: '旋转会清空所有标注',
        content: '已有 ' + (this.data.rects.length + this.data.annotations.length) + ' 个框选/涂鸦，旋转后需重新标注，是否继续？',
        confirmText: '继续旋转',
        cancelText: '取消'
      });
      if (!ok) return;
    }
    wx.showLoading({ title: '旋转中...', mask: true });
    try {
      const r = await FL.rotate90(this.data.originalSrc);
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
    try {
      const { src } = await FL.buildPrintVersion(C, this.data.originalSrc);
      wx.hideLoading();
      this.setData({ printMode: true, printSrc: src, imgSrc: src });
    } catch (e) {
      wx.hideLoading();
      wx.showToast({ title: '打印版生成失败', icon: 'none' });
    }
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
    const src = H.cropRectToImageSpace(this.data.crop, this.data.canvasW, this.data.canvasH, this.data.imgW, this.data.imgH);
    if (!src) {
      wx.showToast({ title: '裁剪区域无效或图片尺寸异常', icon: 'none' });
      return;
    }
    const dest = H.computeOutputSize(src.sw, src.sh);
    wx.showLoading({ title: '裁剪中...', mask: true });
    this.setData({ showExportCanvas: true }, () => {
      CC.cropToTempFile({ page: this, selector: '#export-canvas', imgSrc: this.data.imgSrc, src, dest })
        .then((r) => {
          wx.hideLoading();
          this.setData({
            showExportCanvas: false,
            imgSrc: r.tempFilePath,
            originalSrc: r.tempFilePath,
            crop: null,
            imgW: r.destW, imgH: r.destH,
          });
          this.completeCropFlow();
        })
        .catch(() => {
          wx.hideLoading();
          this.setData({ showExportCanvas: false });
          wx.showToast({ title: '裁剪失败', icon: 'none' });
        });
    });
  },

  onImgLoad(e) {
    wx.hideLoading();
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
      this.openNativeCrop({ returnMode: 'select' });
    }
  },

  onImgError() {
    wx.showToast({ title: '图片加载失败', icon: 'none' });
  },

  // 微信原生图片编辑器:长方形边框 + 4 角拖动 + 旋转,体验和微信聊天里编辑图片一致
  openNativeCrop({ returnMode } = {}) {
    const advance = (newSrc) => {
      const changedSrc = !!newSrc && newSrc !== this.data.imgSrc;
      const patch = { firstCropDone: true, printMode: true, cropReturnMode: '' };
      if (changedSrc) { patch.imgSrc = newSrc; patch.originalSrc = newSrc; patch.erasedSrc = ''; patch.printSrc = ''; }
      if (returnMode) patch.mode = returnMode;
      // 错题流程下,剪裁完成 → 整张图当一个错题,跳过框选,直接进入"标签+下一步"
      if (returnMode === 'select') {
        if (changedSrc) {
          // 图片换源会重载 → 交给 onImgLoad 用真实尺寸补一个铺满的 pendingRect
          this._autoFullRect = true;
        } else if (this.data.canvasW && this.data.canvasH) {
          // 取消裁剪 = 用原图继续:src 不变不会再触发 onImgLoad，必须在这里直接补铺满框，
          // 否则 pendingRect 一直为空 → label-dock/「下一步」卡死、点了没反应。
          patch.pendingRect = { x: 0, y: 0, w: this.data.canvasW, h: this.data.canvasH, label: '' };
          patch.pendingIsFull = true;
          this._autoFullRect = false;
        } else {
          this._autoFullRect = true; // 尺寸未知，兜底等 onImgLoad
        }
      }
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
    const edited = await FL.editMultiPagesSequential(this.data.multiPages.slice());
    const firstSrc = edited[0];
    const firstChanged = firstSrc && firstSrc !== this.data.imgSrc;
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
    if (returnMode === 'select') {
      if (firstChanged || !this.data.canvasW || !this.data.canvasH) {
        this._autoFullRect = true;
      } else {
        patch.pendingRect = { x: 0, y: 0, w: this.data.canvasW, h: this.data.canvasH, label: '' };
        patch.pendingIsFull = true;
        this._autoFullRect = false;
      }
    }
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
    this.setData({ curRect: H.rectFromPoints(this.data.startX, this.data.startY, t.x, t.y) });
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
    if (H.isTooSmall(r)) return;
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
    // 没有待定框时也要能推进（防"下一步点了没反应"）:
    // 已有框 → 直接进选择器;否则把整张图当一道错题（等价于不框选直接保存）。
    if (!this.data.pendingRect) {
      if (this.data.rects.length) { this.setData({ showPicker: true }); return; }
      if (this.data.canvasW && this.data.canvasH) {
        const full = { x: 0, y: 0, w: this.data.canvasW, h: this.data.canvasH, label: this.data.labelText || '' };
        this.setData({ rects: [full], labelText: '', pendingIsFull: false }, () => {
          this.setData({ showPicker: true });
        });
      } else {
        wx.showToast({ title: '请先框选错题', icon: 'none' });
      }
      return;
    }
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
    return H.strokeD(stroke);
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
    const d = await FL.fetchPickerDefaults(C, GT, G, { bookId, gradeStem });
    this.setData({
      pickerSubject: d.subject || this.data.pickerSubject || '',
      pickerGrade: d.grade || this.data.pickerGrade || '',
      pickerTerm: d.term || this.data.pickerTerm || ''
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
      let bookId = (this.data.bookId === 'all') ? '' : (this.data.bookId || '');
      const pages = (this.data.isMulti && this.data.multiPages && this.data.multiPages.length > 1)
        ? this.data.multiPages
        : null;
      const sharedLabel = (this.data.rects[0] && this.data.rects[0].label) || '';
      const ctx = {
        bookId,
        subject,
        gradeStr,
        gradeMeta,
        sharedLabel,
        canvasW: this.data.canvasW,
        canvasH: this.data.canvasH
      };

      const { ids, pairs } = pages
        ? await SP.saveMultiPages(C, pages, ctx)
        : await SP.saveSingleRects(C, this.data.imgSrc, this.data.rects, ctx);

      // 同步 books.count（后台跳个云函数，不阻塞）
      if (bookId) {
        C.call('bookOps', { op: 'syncCount', id: bookId }).catch(() => {});
      } else {
        // 未指定本子时 → 按《<科目><年级>错题试卷》ensure 一个
        bookId = await SP.ensureDefaultBook(C, { subject, gradeStr, gradeMeta, ids });
      }

      // 提取流：复用错题收集，只补 AI 题目标题；失败不拦保存/归档。
      const isExtract = (this.data.flow === 'extract' || this.data.flow === 'erase');
      if (isExtract && pairs && pairs.length) {
        wx.showLoading({ title: 'AI 生成题目中…', mask: true });
        try { await SP.fillExtractTitles(C, pairs, { gradeStr }); } catch (_) { /* 静默 */ }
      }
      wx.hideLoading();

      SP.routeAfterSave({ bookId, subject, gradeStr, rectCount: this.data.rects.length });
    } catch (err) {
      wx.hideLoading();
      wx.showModal({ title: '保存失败', content: '错题需云端保存才算成功。' + friendly(err), showCancel: false });
    } finally {
      this._isSaving = false;
    }
  },

  // === 「导出」菜单 ===
  openExport() { this.setData({ showExportSheet: true }); },
  closeExport() { this.setData({ showExportSheet: false }); },
  exportPdf()     { EM.pdfGuide(this.setData.bind(this)); },
  exportSave()    { EM.saveToAlbum(this.setData.bind(this), this.data.imgSrc); },
  exportCollect() { EM.startCollect(this.setData.bind(this)); },
  exportPrint()   { EM.printGuide(this.setData.bind(this)); },
});
