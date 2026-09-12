const C = require('../../utils/cloud.js');
const CONST = require('../../utils/constants.js');
const { normalizeGradeMeta, gradeStem } = require('../../utils/grade.js');
const G = require('../../utils/grade-state.js');
const { friendly } = require('../../utils/err-msg.js');
const Log = require('../../utils/log.js');
const H = require('./helpers/rect.js');
const GT = require('./helpers/grade-text.js');
const SP = require('./helpers/save-pipeline.js');
const CC = require('./helpers/crop-canvas.js');
const FL = require('./helpers/flow.js');
const EM = require('./helpers/export-menu.js');
const Draft = require('./helpers/draft.js');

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
    firstCropDone: false,
    cropReturnMode: '',
    // 原生裁剪后直接进保存时，隐藏应用内「框选错题」标题/绿条/标签行
    skipFraming: false,
    // 横拍检测：图片为横向时提示一键转正
    landscapeHint: false,
    // 保存分阶段进度：0=未保存 1=扫描 2=上传 3=识别
    saving: false,
    saveStep: 0,
    saveStepNote: ''
  },

  onLoad(q) {
    wx.showLoading({ title: '正在打开...', mask: true });
    const app = getApp();
    if (q && q.multi) {
      // 跨页模式：globalData 用于当前进程快取，持久化草稿用于进程回收后的完整恢复。
      const draft = Draft.loadDraft();
      let pages = app.globalData.multiPagesTemp;
      if (!pages || !pages.length) pages = draft && draft.pages;
      if (pages && pages.length) {
        const draftMatches = !!(draft && draft.pages.length === pages.length
          && draft.pages.every((p, i) => p === pages[i]));
        const multiPageRects = draftMatches ? draft.multiPageRects : {};
        const currentPageIdx = draftMatches ? draft.currentPageIdx : 0;
        const restored = H.restorePageState(multiPageRects[currentPageIdx], pages[currentPageIdx]);
        this._loadedMultiDraft = draftMatches ? draft : null;
        this.setData({
          multiPages: pages,
          currentPageIdx,
          isMulti: true,
          multiPageRects,
          ...restored
        });
      } else {
        // 无可用草稿（globalData 丢且 storage 也无/文件失效）→ 提示重拍
        wx.hideLoading();
        wx.showModal({
          title: '草稿已失效',
          content: '多页拍摄的图片已失效，请返回重新拍摄。',
          showCancel: false,
          success: () => wx.navigateBack()
        });
        return;
      }
      if ((!q.bookId) && draft && draft.bookId) this._pendPatch = { ...(this._pendPatch || {}), bookId: draft.bookId };
      if ((!q.flow) && draft && draft.flow) this._pendPatch = { ...(this._pendPatch || {}), flow: draft.flow };
    } else if (q && q.src) {
      const s = decodeURIComponent(q.src);
      // 单张录题：直接进框选模式（避免初始 'crop' 态闪一下提示），裁剪框由 onImgLoad 居中预置
      this.setData({ imgSrc: s, originalSrc: s, mode: 'select' });
    }
    // 合并同步态：bookId/flow/canvas 一次性 setData，减少 onLoad 首屏桥通信次数
    const patch = this._pendPatch || {};
    this._pendPatch = null;
    if (q && q.bookId) patch.bookId = q.bookId;
    if (q && q.flow) patch.flow = q.flow;
    // getWindowInfo 新 API（基础库 2.20.1+）拿 windowWidth，老版本回退已废弃的 getSystemInfoSync
    const sys = (typeof wx.getWindowInfo === 'function') ? wx.getWindowInfo() : wx.getSystemInfoSync();
    const sideGap = Math.round(sys.windowWidth * 48 / 750);
    const cw = sys.windowWidth - sideGap;
    patch.canvasW = cw;
    patch.canvasH = Math.round(cw * 4 / 3);
    this.setData(patch);
    // 初始化 picker：有 bookId 优先拿 book 的 subject/grade/term，否则用全局年级
    this.initPickerDefaults(q && q.bookId);
    // 记住句柄供 onUnload 清理，避免已卸载页面上 setData
    this._hintTimer = setTimeout(() => this.setData({ showHintToast: false }), 1800);
  },

  onReady() {
    // 触摸层位置量一次：用于把 touch 的 clientX/Y（视口坐标）换算成层内坐标
    this._measureTouchLayer();
    this._initAnnoCanvas();
  },

  onHide() {
    this._saveMultiDraft();
    this._warnDraftWriteFailed();
  },

  onUnload() {
    this._saveMultiDraft();
    this._warnDraftWriteFailed();
    if (this._hintTimer) { clearTimeout(this._hintTimer); this._hintTimer = null; }
    // 兑底: 页面退出时如有残留 loading 一并关掉
    wx.hideLoading();
  },

  // 草稿写失败只在离开页面时提示一次：编辑过程中反复弹窗会打断操作，
  // 但完全不告知等于让用户以为「拍到一半退出也能接着拍」。仅多页模式有意义。
  // _draftClosed = 保存成功或用户已放弃 → 此时草稿本来就不需要了，不该再提示。
  _warnDraftWriteFailed() {
    if (!this._draftWriteFailed || this._draftWarned || this._draftClosed) return;
    this._draftWarned = true;
    if (!this.data.isMulti || this.data.saving) return;
    wx.showModal({
      title: '草稿未能保存',
      content: '本机存储空间不足或不可用，本次多页拍摄的进度不会被保留。建议先保存当前页，再重新拍摄剩余页面。',
      showCancel: false
    });
  },

  _saveMultiDraft() {
    if (!this.data.isMulti || this._draftClosed || !this.data.multiPages.length) return null;
    const currentPageIdx = this.data.currentPageIdx || 0;
    const snapshots = {
      ...this.data.multiPageRects,
      [currentPageIdx]: H.snapshotPageState(this.data)
    };
    const sources = this.data.multiPages.map((page, index) => {
      const state = snapshots[index];
      return index === currentPageIdx ? ((state && state.imgSrc) || page) : page;
    });
    try {
      const pages = Draft.persistPages(sources);
      const multiPageRects = {};
      Object.keys(snapshots).forEach((key) => {
        const index = Number(key);
        const page = pages[index] || sources[index];
        multiPageRects[key] = { ...snapshots[key], imgSrc: page, originalSrc: page };
      });
      const draft = Draft.saveDraft({
        pages,
        bookId: this.data.bookId || '',
        flow: this.data.flow || 'wrong',
        currentPageIdx,
        multiPageRects,
        at: (this._loadedMultiDraft && this._loadedMultiDraft.at) || Date.now()
      });
      this._loadedMultiDraft = draft;
      // 注意：以下直接赋值 this.data 不触发渲染，仅更新内部状态。
      // 调用方 (switchPage/onPicked) 紧跟 setData，届时视图会统一刷新。
      this.data.multiPages = pages;
      this.data.multiPageRects = multiPageRects;
      if (pages[currentPageIdx]) {
        this.data.imgSrc = pages[currentPageIdx];
        this.data.originalSrc = pages[currentPageIdx];
      }
      return draft;
    } catch (e) {
      // 2026-09：草稿是「小程序被回收后恢复整批已拍页」的唯一依据，写失败绝不能静默。
      // 原来直接 return null，用户拍完 10 页被杀进程 → 全部丢失且全程无任何提示。
      // 这里至少留痕 + 标记状态，由离开页面时（onUnload/onPicked）统一提示一次。
      Log.warn('[preview] 多页草稿写入失败，进程回收后已拍页面将无法恢复', e);
      this._draftWriteFailed = true;
      return null;
    }
  },

  // F: 用户明确完成 / 放弃时清掉草稿与 globalData
  _clearMultiDraft() {
    this._draftClosed = true;
    const app = getApp();
    if (app && app.globalData) app.globalData.multiPagesTemp = null;
    Draft.clearDraft();
  },

  switchPage(e) {
    const i = Number(e.currentTarget.dataset.i);
    if (!Number.isInteger(i)) return;
    if (i === this.data.currentPageIdx) return;
    // 保存当前页编辑态，避免多页切换丢失未保存的框选/标注
    const draft = this._saveMultiDraft();
    const pages = (draft && draft.pages) || this.data.multiPages;
    const cache = (draft && draft.multiPageRects) || {
      ...this.data.multiPageRects,
      [this.data.currentPageIdx]: H.snapshotPageState(this.data)
    };
    this.setData({
      currentPageIdx: i,
      ...H.restorePageState(cache[i], pages[i]),
      multiPages: pages,
      multiPageRects: cache
    }, () => {
      this._saveMultiDraft();
      this._drawAnnoCanvas();
    });
  },

  back() {
    // F: 用户放弃 → 清掉多页草稿，避免下次误恢复
    if (this.data.isMulti) this._clearMultiDraft();
    wx.navigateBack();
  },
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
      cropReturnMode: ''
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
        erasedSrc: ''
      });
      this._drawAnnoCanvas([]);
    } catch (e) {
      wx.showToast({ title: '旋转失败', icon: 'none' });
    } finally {
      wx.hideLoading();
    }
  },

  reset() {
    this.setData({
      imgSrc: this.data.originalSrc,
      rotation: 0, rects: [], annotations: [], crop: null,
      erasedSrc: ''
    });
    this._drawAnnoCanvas([]);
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

  // 框选=真裁剪：把每个框按源图裁成单独的临时图（整张就是这道题），复用 #export-canvas。
  // 整图框（没真框选/铺满）或裁剪失败 → 用原图兜底，绝不丢题。
  async _cropRectsToFiles(rects) {
    const list = Array.isArray(rects) ? rects : [];
    const cw = this.data.canvasW, ch = this.data.canvasH;
    const out = [];
    // 先把离屏画布渲染出来再裁
    await new Promise((res) => this.setData({ showExportCanvas: true }, res));
    try {
      for (const r of list) {
        const label = (r && r.label) || '';
        const isFull = !r || (r.x <= 2 && r.y <= 2 && r.w >= cw - 2 && r.h >= ch - 2);
        if (isFull) { out.push({ tempFilePath: this.data.imgSrc, label }); continue; }
        const src = H.cropRectToImageSpace(r, cw, ch, this.data.imgW, this.data.imgH);
        if (!src) { out.push({ tempFilePath: this.data.imgSrc, label }); continue; }
        const dest = H.computeOutputSize(src.sw, src.sh);
        try {
          const cr = await CC.cropToTempFile({ page: this, selector: '#export-canvas', imgSrc: this.data.imgSrc, src, dest });
          out.push({ tempFilePath: (cr && cr.tempFilePath) || this.data.imgSrc, label });
        } catch (_) {
          out.push({ tempFilePath: this.data.imgSrc, label }); // 裁剪失败兜底原图
        }
      }
    } finally {
      this.setData({ showExportCanvas: false });
    }
    return out;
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
    const firstLoad = !this.data.firstCropDone && !this._editorOpened;
    // 用户要求：录题裁剪改回「微信自带裁剪框」→ 单张/提取首张都直接弹 wx.editImage 原生编辑器，
    // 不再用应用内居中裁剪框。原生裁剪完成后整张图当一道错题（_autoFullRect 铺满框），仍可再拖边/补框。
    // 多页拍摄：默认跳过裁剪——每张「未定型」(firstCropDone=false)的页加载即铺满框,整页当一道错题。
    // 切到新页时 restorePageState 会把 firstCropDone 复位,故每页都命中本分支。
    const useMultiSkipCrop = this.data.isMulti && !this.data.firstCropDone && !patch.pendingRect;
    if (useMultiSkipCrop) {
      patch.mode = 'select';
      patch.firstCropDone = true;
      patch.pendingRect = { x: 0, y: 0, w: cw, h: ch, label: '' };
      patch.pendingIsFull = true;
      patch.labelText = '';
    } else if (this._reCenterAfterRotate) {
      // 「一键转正」旋转后 rects/pendingRect 被清空 → 用旋转后真实尺寸铺满框（整图一题），可再拖边调整。
      patch.mode = 'select';
      patch.firstCropDone = true;
      patch.pendingRect = { x: 0, y: 0, w: cw, h: ch, label: '' };
      patch.pendingIsFull = true;
      patch.labelText = '';
      this._reCenterAfterRotate = false;
    }
    // 首张（非多页、未自动铺满）走微信原生裁剪编辑器。
    const openingNative = firstLoad && !useMultiSkipCrop && !patch.pendingRect;
    // 横拍检测：宽明显大于高 = 横向拍摄。开原生裁剪时它自带旋转，不额外提示；关过一次后也不再弹。
    const isLandscape = width > height * 1.15;
    patch.landscapeHint = isLandscape && !openingNative && !this._landscapeDismissed;
    // 原生裁剪换源重载回来：补好铺满框后直接进保存，跳过「框选错题」步骤。
    const autoSaveNow = this._autoSaveAfterCrop && !!patch.pendingRect && !this.data.isMulti;
    if (autoSaveNow) this._autoSaveAfterCrop = false;
    this.setData(patch, () => {
      this._saveMultiDraft();
      this._measureTouchLayer();
      this._initAnnoCanvas();
      if (autoSaveNow) this._goSaveWholeImage();
    });
    if (openingNative) {
      this._editorOpened = true;
      this.openNativeCrop({ returnMode: 'select' });
    }
  },

  // 横拍提示「一键转正」：旋转 90° 转为竖向，并在 onImgLoad 重新居中裁剪框
  fixOrientation() {
    this._landscapeDismissed = true;
    this._reCenterAfterRotate = true;
    this.setData({ landscapeHint: false });
    this.rotate();
  },
  dismissLandscapeHint() {
    this._landscapeDismissed = true;
    this.setData({ landscapeHint: false });
  },
  // 保存浮层吞触摸滚动，防穿透
  noop() {},

  onImgError() {
    // 必须 hideLoading：否则 onLoad 的「正在打开...」mask 一直挂着 → 整页点不了
    wx.hideLoading();
    wx.showToast({ title: '图片加载失败，请返回重拍', icon: 'none' });
  },

  // 微信原生图片编辑器:长方形边框 + 4 角拖动 + 旋转,体验和微信聊天里编辑图片一致
  openNativeCrop({ returnMode } = {}) {
    const advance = (newSrc) => {
      const changedSrc = !!newSrc && newSrc !== this.data.imgSrc;
      const patch = { firstCropDone: true, cropReturnMode: '' };
      if (changedSrc) { patch.imgSrc = newSrc; patch.originalSrc = newSrc; patch.erasedSrc = ''; }
      if (returnMode) patch.mode = returnMode;
      // 录题流程:微信原生裁剪已经把这道错题框出来了。
      //   · 单图(录题/提取)：整张裁好的图当一道错题,跳过应用内「框选错题」步骤,直接进保存(科目选择器)。
      //   · 多页：仍铺满框进框选（多页要逐页收集，不能裁完一页就保存）。
      let goSaveNow = false;
      if (returnMode === 'select') {
        if (this.data.isMulti) {
          if (changedSrc) {
            this._autoFullRect = true;
          } else if (this.data.canvasW && this.data.canvasH) {
            patch.pendingRect = { x: 0, y: 0, w: this.data.canvasW, h: this.data.canvasH, label: '' };
            patch.pendingIsFull = true;
            this._autoFullRect = false;
          } else {
            this._autoFullRect = true;
          }
        } else if (changedSrc) {
          // 图片换源会重载 → 交给 onImgLoad 用真实尺寸补铺满框后再进保存
          this._autoFullRect = true;
          this._autoSaveAfterCrop = true;
        } else if (this.data.canvasW && this.data.canvasH) {
          // 取消裁剪 / 确认未改:src 不变不会再触发 onImgLoad，尺寸已知 → 当场进保存
          this._autoFullRect = false;
          goSaveNow = true;
        } else {
          this._autoFullRect = true; // 尺寸未知，兜底等 onImgLoad
          this._autoSaveAfterCrop = true;
        }
      }
      this.setData(patch, () => {
        this._saveMultiDraft();
        if (goSaveNow) this._goSaveWholeImage();
      });
    };
    if (typeof wx.editImage !== 'function') {
      // 老版本基础库兜底:不弹编辑器,直接进入下一步
      wx.showToast({ title: '当前微信版本太旧,跳过裁剪', icon: 'none' });
      advance();
      return;
    }
    // 多页也只裁【当前页】(this.data.imgSrc 即当前页)：advance 更新当前页图，
    // _saveMultiDraft 随后把裁好的图写回 multiPages[currentPageIdx]，不再一次性弹所有页。
    wx.editImage({
      src: this.data.imgSrc,
      success: (res) => advance(res && res.tempFilePath),
      fail: () => advance()   // 用户点取消 / 系统不支持 → 用原图继续
    });
  },

  // 原生裁剪后:整张图当一道错题,直接弹科目选择器保存(skipFraming 隐藏「框选错题」标题/绿条/标签行)。
  _goSaveWholeImage() {
    const cw = this.data.canvasW, ch = this.data.canvasH;
    if (!cw || !ch) return;
    const full = { x: 0, y: 0, w: cw, h: ch, label: '' };
    // 合并为单次 setData：showPicker 与 rects 同批下发即可（setData 本身是原子的，
    // 不需要等回调再开弹窗），少一次 setData 往返。
    this.setData({ rects: [full], pendingRect: null, pendingIsFull: false, skipFraming: true, showPicker: true });
  },

  // 触摸层是普通 <view>，touch 事件只有 clientX/Y（视口坐标），没有 canvas 的 x/y。
  // 量一次触摸层左上角，clientX/Y 减去它即得层内坐标（与矩形/涂鸦渲染同一坐标系）。
  _measureTouchLayer() {
    try {
      wx.createSelectorQuery().select('.touch-layer').boundingClientRect((r) => {
        if (r) { this._layerLeft = r.left; this._layerTop = r.top; }
      }).exec();
    } catch (e) { /* 量不到就退化为视口坐标，不致崩 */ }
  },
  _touchPoint(e) {
    const t = (e.touches && e.touches[0]) || (e.changedTouches && e.changedTouches[0]);
    if (!t) return null;
    // 老逻辑用的 t.x/t.y 在 <view> 触摸事件里是 undefined（那是 canvas 专有）→ 取 clientX/Y
    const cx = t.clientX != null ? t.clientX : t.x;
    const cy = t.clientY != null ? t.clientY : t.y;
    if (cx == null || cy == null) return null;
    return { x: cx - (this._layerLeft || 0), y: cy - (this._layerTop || 0) };
  },

  // ===== Canvas 2D 涂鸦渲染：替代 wx:for 嵌套 view 节点，避免长笔触 DOM 暴涨 =====
  _initAnnoCanvas() {
    wx.createSelectorQuery()
      .select('#annoCanvas')
      // NodesRef.node 的参数是回调，不接受配置对象；错误传对象会在部分开发者工具触发
      // 渲染层 `this._getData is not a function`。fields 是获取 Canvas 2D 节点的兼容写法。
      .fields({ node: true, size: true })
      .exec((res) => {
        if (!res || !res[0] || !res[0].node) return;
        const canvas = res[0].node;
        const ctx = canvas.getContext('2d');
        const sys = (typeof wx.getWindowInfo === 'function')
          ? wx.getWindowInfo()
          : wx.getSystemInfoSync();
        const dpr = sys.pixelRatio || 1;
        const w = this.data.canvasW || 300;
        const h = this.data.canvasH || 400;
        canvas.width = Math.round(w * dpr);
        canvas.height = Math.round(h * dpr);
        ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
        this._annoCanvas = canvas;
        this._annoCtx = ctx;
        // 笔触线宽 ≈ 8rpx（与旧 anno-dot 视觉一致）
        this._annoLineWidth = Math.max(2, Math.round(8 * sys.windowWidth / 750));
        this._drawAnnoCanvas();
      });
  },
  _drawAnnoCanvas(overrideAnnotations) {
    const ctx = this._annoCtx;
    if (!ctx) return;
    const w = this.data.canvasW;
    const h = this.data.canvasH;
    ctx.clearRect(0, 0, w, h);
    ctx.strokeStyle = '#ff5252';
    ctx.lineWidth = this._annoLineWidth || 3;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    // 已完成的笔触
    const strokes = overrideAnnotations || this.data.annotations || [];
    for (const s of strokes) {
      this._drawStroke(ctx, s);
    }
    // 正在画的笔触：直接从累积点数组绘制，不经 setData
    const pts = this._curStrokePoints;
    if (pts && pts.length > 1) {
      ctx.beginPath();
      ctx.moveTo(pts[0][0], pts[0][1]);
      for (let i = 1; i < pts.length; i++) {
        ctx.lineTo(pts[i][0], pts[i][1]);
      }
      ctx.stroke();
    }
  },
  _drawStroke(ctx, stroke) {
    if (!stroke || !stroke.points || !stroke.points.length) return;
    const pts = stroke.points;
    ctx.beginPath();
    ctx.moveTo(pts[0][0], pts[0][1]);
    if (pts.length === 1) {
      ctx.lineTo(pts[0][0] + 0.1, pts[0][1] + 0.1); // 单点也要可见
    } else {
      for (let i = 1; i < pts.length; i++) {
        ctx.lineTo(pts[i][0], pts[i][1]);
      }
    }
    ctx.stroke();
  },

  // 触摸逻辑 (根据 mode 走不同分支)
  tStart(e) {
    const t = this._touchPoint(e);
    if (!t) return;   // 触点/坐标缺失：直接返回，不再 setData(undefined)，消除控制台告警
    // M5: 落笔重置节流时间戳，保证首帧立即渲染
    this._lastMoveTs = 0;
    if (this.data.mode === 'annotate') {
      // M5: 轨迹点累积到挂 this 的数组，tMove 每帧 push、避免每帧拷贝整条 points
      this._curStrokePoints = [[t.x, t.y]];
      this.setData({ drawing: true });
      this._drawAnnoCanvas();
      return;
    }
    if (this.data.mode !== 'crop' && this.data.mode !== 'select') return;
    // select 模式：已有待定框时优先「调整」（拖角拉伸 / 框内整体平移），而不是重画一个新框。
    if (this.data.mode === 'select' && this.data.pendingRect) {
      const hit = this._hitRect(this.data.pendingRect, t);
      if (hit) {
        this._rectDrag = { kind: hit.kind, corner: hit.corner, startX: t.x, startY: t.y, orig: { ...this.data.pendingRect } };
        this.setData({ drawing: true });
        return;
      }
    }
    // 否则：手指落点 → 开始画新矩形，松开生效
    this._rectDrag = null;
    this._pendingRect = { x: t.x, y: t.y, w: 0, h: 0 };
    this.setData({
      drawing: true,
      startX: t.x, startY: t.y,
      curRect: { x: t.x, y: t.y, w: 0, h: 0 }
    });
  },
  tMove(e) {
    if (!this.data.drawing) return;
    const t = this._touchPoint(e);
    if (!t) return;
    // M5: touchmove 每帧节流到 ~30fps（间隔 < 33ms 直接 return，不 setData）。
    const now = Date.now();
    if (this.data.mode === 'annotate') {
      // 点始终记录（不丢轨迹），仅渲染节流；避免每帧 [...points, p] 重建 O(n) 数组
      this._curStrokePoints.push([t.x, t.y]);
      if (now - (this._lastMoveTs || 0) < 33) return;
      this._lastMoveTs = now;
      // Canvas 2D 直接绘制，不经 setData（消除每帧 wx:for 重建 DOM 节点）
      this._drawAnnoCanvas();
      return;
    }
    // select 模式调整已有框：拖角拉伸 / 框内整体平移
    if (this._rectDrag) {
      const r = this._resizeOrMove(this._rectDrag, t);
      this._pendingRect = r;
      if (now - (this._lastMoveTs || 0) < 33) return;
      this._lastMoveTs = now;
      const label = (this.data.pendingRect && this.data.pendingRect.label) || '';
      this.setData({ pendingRect: { ...r, label }, pendingIsFull: false });
      return;
    }
    // rect 模式：始终记录最新 rect 供 tEnd 收尾，渲染节流
    const rect = H.rectFromPoints(this.data.startX, this.data.startY, t.x, t.y);
    this._pendingRect = rect;
    if (now - (this._lastMoveTs || 0) < 33) return;
    this._lastMoveTs = now;
    this.setData({ curRect: rect });
  },
  tEnd() {
    if (this.data.mode === 'annotate') {
      // M5: 节流可能跳过最后几帧，落笔用累积的 _curStrokePoints 还原完整轨迹（最后一段不丢）
      const pts = this._curStrokePoints || [];
      this._curStrokePoints = []; // 落库后清空
      if (pts.length > 2) {
        const newAnnotations = [...this.data.annotations, { type: 'pen', points: pts.slice() }];
        this.setData({ annotations: newAnnotations, drawing: false });
        this._drawAnnoCanvas(newAnnotations);
      } else {
        this.setData({ drawing: false });
        this._drawAnnoCanvas();
      }
      return;
    }
    // select 调整已有框收尾：保留标签、落定最终框（move 保持尺寸，resize 允许变形）
    if (this._rectDrag) {
      const finalR = this._clampRect(this._pendingRect || this.data.pendingRect, this._rectDrag.kind === 'move');
      const label = (this.data.pendingRect && this.data.pendingRect.label) || '';
      this._rectDrag = null;
      this._pendingRect = null;
      this.setData({ drawing: false, pendingRect: { ...finalR, label }, pendingIsFull: false });
      return;
    }
    // M5: 用累积的 _pendingRect 收尾，保证最后一帧（被节流跳过的）也生效
    const r = this._pendingRect || this.data.curRect;
    this._pendingRect = null;
    this.setData({ drawing: false, curRect: null });
    if (H.isTooSmall(r)) return;
    if (this.data.mode === 'crop') {
      this.setData({ crop: r });
    } else {
      // 用户手动框选了一个真实区域 → 取消"整图作为单题"标志
      this.setData({ pendingRect: { ...r, label: '' }, labelText: '', pendingIsFull: false });
    }
  },

  // ===== 居中裁剪框：命中测试 + 拖角拉伸 / 框内平移 + 边界约束 =====
  // 角句柄热区半径(px)；最小框边长(px)
  _hitRect(rect, t) {
    if (!rect) return null;
    const HD = 28;
    const corners = {
      tl: { x: rect.x, y: rect.y },
      tr: { x: rect.x + rect.w, y: rect.y },
      bl: { x: rect.x, y: rect.y + rect.h },
      br: { x: rect.x + rect.w, y: rect.y + rect.h }
    };
    for (const c of ['tl', 'tr', 'bl', 'br']) {
      if (Math.abs(t.x - corners[c].x) <= HD && Math.abs(t.y - corners[c].y) <= HD) {
        return { kind: 'resize', corner: c };
      }
    }
    // 四条边（取中段，避开已被角句柄占用的两端）：拖边只改单方向尺寸。
    const left = rect.x, right = rect.x + rect.w, top = rect.y, bottom = rect.y + rect.h;
    const inX = t.x > left + HD && t.x < right - HD;
    const inY = t.y > top + HD && t.y < bottom - HD;
    if (Math.abs(t.y - top) <= HD && inX) return { kind: 'resize', corner: 't' };
    if (Math.abs(t.y - bottom) <= HD && inX) return { kind: 'resize', corner: 'b' };
    if (Math.abs(t.x - left) <= HD && inY) return { kind: 'resize', corner: 'l' };
    if (Math.abs(t.x - right) <= HD && inY) return { kind: 'resize', corner: 'r' };
    if (t.x >= rect.x && t.x <= rect.x + rect.w && t.y >= rect.y && t.y <= rect.y + rect.h) {
      return { kind: 'move' };
    }
    return null;
  },
  _resizeOrMove(drag, t) {
    const o = drag.orig;
    if (drag.kind === 'move') {
      return this._clampRect({ x: o.x + (t.x - drag.startX), y: o.y + (t.y - drag.startY), w: o.w, h: o.h }, true);
    }
    // resize：被拖的角/边动，其对角(边)固定
    let x1 = o.x, y1 = o.y, x2 = o.x + o.w, y2 = o.y + o.h;
    switch (drag.corner) {
      case 'tl': x1 = t.x; y1 = t.y; break;
      case 'tr': x2 = t.x; y1 = t.y; break;
      case 'bl': x1 = t.x; y2 = t.y; break;
      case 'br': x2 = t.x; y2 = t.y; break;
      case 't': y1 = t.y; break;    // 上边
      case 'b': y2 = t.y; break;    // 下边
      case 'l': x1 = t.x; break;    // 左边
      case 'r': x2 = t.x; break;    // 右边
      default: x2 = t.x; y2 = t.y;
    }
    return this._clampRect({ x: Math.min(x1, x2), y: Math.min(y1, y2), w: Math.abs(x2 - x1), h: Math.abs(y2 - y1) }, false);
  },
  // keepSize=true（平移）：整体夹进画布、不改尺寸；false（拉伸）：限最小边长再夹进画布
  _clampRect(rect, keepSize) {
    const cw = this.data.canvasW, ch = this.data.canvasH;
    const MIN = 40;
    let { x, y, w, h } = rect;
    if (keepSize) {
      w = Math.min(w, cw); h = Math.min(h, ch);
      x = Math.max(0, Math.min(x, cw - w));
      y = Math.max(0, Math.min(y, ch - h));
    } else {
      w = Math.max(MIN, Math.min(w, cw));
      h = Math.max(MIN, Math.min(h, ch));
      x = Math.max(0, Math.min(x, cw - MIN));
      y = Math.max(0, Math.min(y, ch - MIN));
      if (x + w > cw) w = cw - x;
      if (y + h > ch) h = ch - y;
    }
    return { x, y, w, h };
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
    this._drawAnnoCanvas(a);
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
        this.setData({ rects: [full], labelText: '', pendingIsFull: false, showPicker: true });
      } else {
        // 此分支命中条件：没 pendingRect、rects 空、且 canvasW/canvasH 还没就绪
        // —— 说明底图还没加载完，用户点了"下一步"。
        // 文案要给"等一下"而不是"请先框选错题"，否则用户会以为框选交互坏了。
        wx.showToast({ title: '图片加载中，请稍候', icon: 'none' });
      }
      return;
    }
    const rects = [
      ...this.data.rects,
      { ...this.data.pendingRect, label: this.data.labelText || '' }
    ];
    this.setData({ rects, pendingRect: null, labelText: '', showPicker: true });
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

  // 取消保存：恢复「框选错题」兜底界面（rects 仍在，floating-save 可重新进保存）
  closePicker() { this.setData({ showPicker: false, skipFraming: false }); },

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
    const { subject, grade, term, sourceType, examType } = e.detail;
    this.setData({ showPicker: false, pickerSubject: subject, pickerGrade: grade, pickerTerm: term });
    // 分阶段进度浮层：1=扫描(本地裁剪) → 2=上传云端 → 3=识别入库
    this.setData({ saving: true, saveStep: 1, saveStepNote: '' });

    try {
      const gradeMeta = normalizeGradeMeta(grade, term);
      const gradeStr = gradeMeta.grade;
      let bookId = (this.data.bookId === 'all') ? '' : (this.data.bookId || '');
      const multiDraft = this.data.isMulti ? this._saveMultiDraft() : null;
      const pages = (this.data.isMulti && this.data.multiPages && this.data.multiPages.length > 1)
        ? ((multiDraft && multiDraft.pages) || this.data.multiPages)
        : null;
      const sharedLabel = (this.data.rects[0] && this.data.rects[0].label) || '';
      const ctx = {
        bookId,
        subject,
        gradeStr,
        gradeMeta,
        sharedLabel,
        // 学校从用户档案带入（users.school），录题自动留存，省去每次选
        school: (wx.getStorageSync('user') || {}).school || '',
        // 业务来源/考试类型（保存弹窗可选，整套题统一）+ 学年自动
        sourceType: sourceType || '',
        examType: examType || '',
        year: CONST.currentSchoolYear(),
        canvasW: this.data.canvasW,
        canvasH: this.data.canvasH,
        // 进度回调：save-pipeline 在上传/入库阶段点亮对应步骤
        onStage: (step) => { if (this.data.saving) this.setData({ saveStep: step }); }
      };

      let saveResult;
      if (pages) {
        saveResult = await SP.saveMultiPages(C, pages, ctx);
      } else {
        // 框选=真裁剪：每个框裁成单独的图各存一道错题（所见即所得）；
        // 裁剪整体失败 → 兜底回原 rect 存法，绝不丢题。
        let crops = null;
        try { crops = await this._cropRectsToFiles(this.data.rects); } catch (_) { crops = null; }
        saveResult = (crops && crops.length)
          ? await SP.saveCroppedRects(C, crops, ctx)
          : await SP.saveSingleRects(C, this.data.imgSrc, this.data.rects, ctx);
      }
      const { ids } = saveResult;
      // 一道也没存成功 = 失败：抛出去走「保存失败」（多页草稿因此保留、可重试）。
      // 否则会假装成功、清草稿、跳成功页显示 0 道 —— 多页全丢用户还以为存好了。
      if (!ids || !ids.length) throw new Error('一道也没保存成功，请重试');

      // 同步 books.count（后台跳个云函数，不阻塞）
      if (bookId) {
        C.call('bookOps', { op: 'syncCount', id: bookId }).catch(() => {});
      } else {
        // 未指定本子时 → 按《<科目><年级>错题试卷》ensure 一个
        bookId = await SP.ensureDefaultBook(C, { subject, gradeStr, gradeMeta, ids });
      }

      // 试题提取：现在只拍照 + 保存图片，最简单。不再自动去手写/AI 识别。
      // 去手写改为用户在详情页手动点「去手写」(组卷需要带图形干净图时再用)。

      // ★ 2026-09：部分失败必须显式告知。此前只校验「一道都没成」，于是框选 5 道
      // 因 addWrong 限流/总数超限只入库 3 道时，UI 照常跳成功页、用户以为就框了 3 道，
      // 已裁好的临时图也一并丢掉。现在三条保存路径都回传 expected/failures，
      // 任何 ids.length < expected 都拦下来让用户确认后再走。
      const expected = Number(saveResult.expected) || ids.length;
      const lost = Math.max(0, expected - ids.length);
      if (lost > 0) {
        const firstFail = (saveResult.failures && saveResult.failures[0]) || {};
        const why = firstFail.code === 'rate_limited'
          ? '保存太快了，请稍等几秒再试'
          : (friendly(firstFail) || '网络或云端暂时不可用');
        await new Promise((resolve) => wx.showModal({
          title: '部分错题未保存',
          content: `共 ${expected} 道，成功 ${ids.length} 道，${lost} 道未保存。\n原因：${why}\n成功的已入库，可回到本页重试未保存的。`,
          confirmText: '知道了',
          showCancel: false,
          complete: resolve
        }));
      }

      // F: 多页保存成功 → 清掉草稿。★ 改为「全部页都成功」才清：部分失败时草稿是
      // 用户重拍/重试的唯一依据，清掉等于把丢掉的页永久删除。
      if (this.data.isMulti && lost === 0) this._clearMultiDraft();

      // 成功道数用实际入库的 ids.length（多页时=页数；原来错用当前页 rects.length 恒显 1）
      SP.routeAfterSave({ bookId, subject, gradeStr, rectCount: ids.length });
    } catch (err) {
      wx.showModal({ title: '保存失败', content: '错题需云端保存才算成功。' + friendly(err), showCancel: false });
    } finally {
      this._isSaving = false;
      this.setData({ saving: false, saveStep: 0, saveStepNote: '' });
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
