// pages/search-camera/search-camera.js
// 拍照解题的全屏拍照页（从「拍照解题」tab 引导页 navigateTo 进入 → 无 tabBar；custom nav → 无系统顶栏）。
// 流程：相机取景 → 拍照/相册 → 上传 + AI 解析 → 出答案 → 可「再拍一题」或「加入错题本」。
// 加入错题本 = 存进专属「拍照解题」本（幂等建本）+ 挂已拿到的 AI 答案，不二次调 AI（不重复扣额度）。
const C = require('../../utils/cloud.js');
const AISolve = require('../../utils/ai-solve.js');
const Auth = require('../../utils/auth.js');
const Access = require('../../utils/access.js');
const G = require('../../utils/grade-state.js');
const R = require('../../utils/routes.js');
const Log = require('../../utils/log.js');
const { friendly } = require('../../utils/err-msg.js');
const FM = require('../../utils/format-math.js');
const MR = require('../../utils/math-render.js');
const { buildAiBlocks } = require('../detail/detail-helpers.js');
// 应用内框选（不用 wx.editImage）：复用 preview 的裁剪纯函数 + canvas 裁剪
const RECT = require('../preview/helpers/rect.js');
const CC = require('../preview/helpers/crop-canvas.js');

// 批次3-P1-11：解析等待的分阶段文案（与 detail.js 的 AI_WAIT_STAGES 同源），覆盖
// 读图 → 解题 → 超时降速重试全链路。
// 搜题是一次性动作且同步调用不可中止，不提供取消入口（语义模糊，失败即整体回退）。
const STAGE_TEXT = {
  vision: 'DeepSeek 正在读题 (1/2)…',
  solving: 'DeepSeek 正在解题 (2/2)…',
  retrying: '首次思考超时，降速重试中…',
  done: '整理答案…'
};

Page({
  data: {
    // 状态机：idle 取景 / crop 框选 / analyzing 解析中 / result 出答案
    phase: 'idle',
    cameraAuthed: false,
    // 闸门（未登录/试用过期）：非空即遮罩，不初始化相机
    blocked: false,
    blockReason: '',
    // 框选（crop）：题图 + 裁剪框（stage 内 px 坐标）
    cropSrc: '',                 // 待裁的题图本地路径
    stageW: 0, stageH: 0,        // 裁剪舞台尺寸（px）
    imgBox: null,                // 图片在舞台内的实际显示区 {left,top,w,h}（aspectFit 后）
    cropRect: null,              // 裁剪框 {x,y,w,h}（stage 内 px）
    // result 展示
    photo: '',
    answerHtml: '',
    explainHtml: '',
    aiBlocks: [],
    aiMultiCount: 0,
    stepsHtml: [],
    ocrText: '',
    kps: [],
    analyzingText: 'DeepSeek 正在读题解题…',
    saved: false
  },
  onLoad() {
    // 双保险闸门（引导页已拦一次；这里冷启动直达也拦）
    if (!Access.ensureAccess()) {
      let user = {};
      try { user = wx.getStorageSync('user') || {}; } catch (_) { user = {}; }
      this.setData({ blocked: true, blockReason: user.loggedIn ? 'vip' : 'login' });
      return;
    }
    this.requestCam();
  },
  // 返回引导页（本页是 navigateTo 进来的；冷启动直达兜底切首页 tab）
  back() {
    wx.navigateBack({ fail: () => wx.switchTab({ url: '/pages/home/home', fail: () => {} }) });
  },
  onUnload() {
    // 作废在途解析：不置标志的话，解析失败弹窗会弹在用户已到达的其他页面上
    // （shoot/detail/analysis 均有同类守卫，本页此前漏了）
    this._unloaded = true;
  },
  async requestCam() {
    const ok = await Auth.request('scope.camera');
    if (ok) { this.setData({ cameraAuthed: true }); this._ctx = wx.createCameraContext(); }
  },
  camError(e) { Log.warn('search-camera cam err', e && e.detail); },
  noop() {},
  gateAction() {
    if (this.data.blockReason === 'vip') wx.navigateTo({ url: R.vip(), fail: () => {} });
    else wx.switchTab({ url: '/pages/profile/profile', fail: () => {} });
  },

  async shoot() {
    if (!this.data.cameraAuthed || !this._ctx) {
      const paths = await Auth.chooseImage({ count: 1, sourceType: ['camera', 'album'] }).catch(() => null);
      if (paths && paths[0]) this.frameThenAnalyze(paths[0]);
      return;
    }
    this._ctx.takePhoto({
      quality: 'high',
      success: (res) => this.frameThenAnalyze(res.tempImagePath),
      fail: () => wx.showToast({ title: '拍照没成，再拍一张看看', icon: 'none' })
    });
  },
  async album() {
    const paths = await Auth.chooseImage({ count: 1, sourceType: ['album'] }).catch(() => null);
    if (paths && paths[0]) this.frameThenAnalyze(paths[0]);
  },

  // 应用内框选（不用 wx.editImage）：拍完进裁剪层 —— 量舞台 + 图片显示区，给个默认居中裁剪框。
  async frameThenAnalyze(tempPath) {
    if (!tempPath) { wx.showToast({ title: '图片路径无效', icon: 'none' }); return; }
    // 拿图片自然尺寸（算 aspectFit 后的显示区）
    let info;
    try {
      info = await new Promise((res, rej) => wx.getImageInfo({ src: tempPath, success: res, fail: rej }));
    } catch (_) { info = null; }
    this._imgNat = info ? { w: info.width, h: info.height } : null;
    this._cropSrc = tempPath;
    this.setData({ phase: 'crop', cropSrc: tempPath, cropRect: null, imgBox: null }, () => {
      this._measureStage();
    });
  },
  // 量裁剪舞台尺寸 → 算图片 aspectFit 显示区 → 放一个默认内缩裁剪框
  _measureStage() {
    wx.createSelectorQuery().select('.crop-stage').boundingClientRect((r) => {
      if (!r || !r.width || !r.height) return;
      this._stageLeft = r.left; this._stageTop = r.top;
      const stageW = r.width, stageH = r.height;
      const nat = this._imgNat || { w: stageW, h: stageH };
      // aspectFit：图等比缩放塞进舞台，居中
      const scale = Math.min(stageW / nat.w, stageH / nat.h);
      const dispW = nat.w * scale, dispH = nat.h * scale;
      const left = (stageW - dispW) / 2, top = (stageH - dispH) / 2;
      const imgBox = { left, top, w: dispW, h: dispH };
      // 默认裁剪框：图片显示区内缩 8%
      const inset = 0.08;
      const cropRect = {
        x: left + dispW * inset, y: top + dispH * inset,
        w: dispW * (1 - inset * 2), h: dispH * (1 - inset * 2)
      };
      this.setData({ stageW, stageH, imgBox, cropRect });
    }).exec();
  },
  // 触点 → 舞台内坐标
  _pt(e) {
    const t = (e.touches && e.touches[0]) || (e.changedTouches && e.changedTouches[0]);
    if (!t) return null;
    const cx = t.clientX != null ? t.clientX : t.x;
    const cy = t.clientY != null ? t.clientY : t.y;
    if (cx == null || cy == null) return null;
    return { x: cx - (this._stageLeft || 0), y: cy - (this._stageTop || 0) };
  },
  // 按下：命中任意一条边/角 → 拉伸对应边；命中框内 → 整体平移；框外/别处按下不做任何事。
  // 边命中 = 只拉那一条边；角命中 = 同时拉相邻两条边。8 向拉伸，普通相册裁剪框的手感。
  cropStart(e) {
    const p = this._pt(e); if (!p) return;
    const r = this.data.cropRect; if (!r) return;
    const EDGE = 40;            // 边命中带宽（px）：手指落在边线附近这么宽都算拉这条边
    const x1 = r.x, y1 = r.y, x2 = r.x + r.w, y2 = r.y + r.h;
    // 触点落在框范围内（含边带外扩）才处理，否则视为框外、纹丝不动
    if (p.x < x1 - EDGE || p.x > x2 + EDGE || p.y < y1 - EDGE || p.y > y2 + EDGE) { this._drag = null; return; }
    const edges = {
      l: Math.abs(p.x - x1) < EDGE, r: Math.abs(p.x - x2) < EDGE,
      t: Math.abs(p.y - y1) < EDGE, b: Math.abs(p.y - y2) < EDGE
    };
    if (edges.l || edges.r || edges.t || edges.b) {
      this._drag = { kind: 'resize', edges, orig: { ...r } };
      return;
    }
    // 内部（离所有边都远）→ 整体平移
    if (p.x > x1 && p.x < x2 && p.y > y1 && p.y < y2) {
      this._drag = { kind: 'move', startX: p.x, startY: p.y, orig: { ...r } };
      return;
    }
    this._drag = null;
  },
  cropMove(e) {
    if (!this._drag) return;
    const p = this._pt(e); if (!p) return;
    const box = this.data.imgBox; if (!box) return;
    const clampX = (x) => Math.max(box.left, Math.min(box.left + box.w, x));
    const clampY = (y) => Math.max(box.top, Math.min(box.top + box.h, y));
    const d = this._drag;
    let nr;
    if (d.kind === 'move') {
      let nx = d.orig.x + (p.x - d.startX), ny = d.orig.y + (p.y - d.startY);
      nx = Math.max(box.left, Math.min(box.left + box.w - d.orig.w, nx));
      ny = Math.max(box.top, Math.min(box.top + box.h - d.orig.h, ny));
      nr = { x: nx, y: ny, w: d.orig.w, h: d.orig.h };
    } else { // resize：按命中的边跟手拉，未命中的边固定；限最小边长，避免拉成一条线/翻转
      const o = d.orig; const px = clampX(p.x), py = clampY(p.y);
      const MIN = 80;
      let x1 = o.x, y1 = o.y, x2 = o.x + o.w, y2 = o.y + o.h;
      const g = d.edges;
      if (g.l) x1 = Math.min(px, x2 - MIN);
      if (g.r) x2 = Math.max(px, x1 + MIN);
      if (g.t) y1 = Math.min(py, y2 - MIN);
      if (g.b) y2 = Math.max(py, y1 + MIN);
      nr = RECT.rectFromPoints(x1, y1, x2, y2);
    }
    // 节流到 ~30fps：拖动每帧算出的最新框挂 this._pendingRect，间隔 <33ms 不 setData；
    // 松手 cropEnd 补最后一帧，保证终态不丢（照 preview.js tMove 做法，消除拖动卡顿）。
    this._pendingRect = nr;
    const now = Date.now();
    if (now - (this._lastMoveTs || 0) < 33) return;
    this._lastMoveTs = now;
    this.setData({ cropRect: nr });
  },
  cropEnd() {
    // 补最后一帧：节流可能丢掉松手前的最新位置，这里落定
    if (this._drag && this._pendingRect) this.setData({ cropRect: this._pendingRect });
    this._drag = null; this._pendingRect = null; this._lastMoveTs = 0;
  },

  // 重拍 → 回取景
  recrop() {
    this._drag = null; this._cropSrc = ''; this._imgNat = null;
    this.setData({ phase: 'idle', cropSrc: '', cropRect: null, imgBox: null });
  },
  // 确认框选 → 裁出这道题 → 解析。框太小则提示重框。
  async confirmCrop() {
    const r = this.data.cropRect, box = this.data.imgBox, src = this._cropSrc;
    if (!r || !box || !src) return;
    if (RECT.isTooSmall(r, 40)) { wx.showToast({ title: '框选区域太小，请框大一点', icon: 'none' }); return; }
    const nat = this._imgNat;
    // 无自然尺寸（getImageInfo 失败）→ 兜底整图解析
    if (!nat) { this.handleImage(src); return; }
    wx.showLoading({ title: '处理中…', mask: true });
    try {
      // 裁剪框是相对「图片显示区 imgBox」的 → 先转成相对图片显示区左上的坐标，再映射到原图像素
      const local = { x: r.x - box.left, y: r.y - box.top, w: r.w, h: r.h };
      const srcRect = RECT.cropRectToImageSpace(local, box.w, box.h, nat.w, nat.h);
      if (!srcRect) { wx.hideLoading(); this.handleImage(src); return; }
      const dest = RECT.computeOutputSize(srcRect.sw, srcRect.sh);
      const cr = await CC.cropToTempFile({ page: this, selector: '#crop-canvas', imgSrc: src, src: srcRect, dest });
      wx.hideLoading();
      this.handleImage((cr && cr.tempFilePath) || src);
    } catch (e) {
      wx.hideLoading();
      Log.warn('裁剪失败，用原图解析', e);
      this.handleImage(src); // 裁剪失败兜底整图
    }
  },

  // 上传 + AI 解析 → 出答案
  async handleImage(tempPath) {
    if (!tempPath) { wx.showToast({ title: '图片路径无效', icon: 'none' }); return; }
    if (!Access.ensureAccess()) return;
    this.setData({ phase: 'analyzing', photo: tempPath, saved: false, analyzingText: STAGE_TEXT.vision });
    try {
      // fileID 必须带 openid 路径（uploadImage 保证）→ 才能过 aiAnalyzeWrong 的 verifyOwnership
      const fileID = await C.uploadImage(tempPath, 'wrong');
      if (this._unloaded) return;
      const userGrade = G.currentUserGrade();
      const r = await AISolve.analyze(C, {
        fileID, userGrade, search: true
      }, {
        onStage: (stage) => this.setData({ analyzingText: STAGE_TEXT[stage] || STAGE_TEXT.vision }),
        isCancelled: () => !!this._unloaded
      });
      if (this._unloaded) return;
      if (!r || !r.ok) {
        Log.warn('搜题解析失败', r);
        wx.showModal({ title: '解析失败', content: friendly(r || '解析失败'), showCancel: false });
        this.setData({ phase: 'idle' });
        return;
      }
      // 缓存原始结果，「加入错题本」直接复用，不再二次调 AI（不重复扣额度）
      this._last = { fileID, tempPath, r };
      const answer = FM.format(r.answer);
      const explain = FM.format(r.explain);
      const steps = FM.formatList(r.steps);
      const answerBlocks = buildAiBlocks(answer, explain, r.questionCount, steps);
      this.setData({
        phase: 'result',
        answerHtml: MR.toRichText(answer),
        explainHtml: MR.toRichText(explain),
        aiBlocks: answerBlocks.blocks,
        aiMultiCount: answerBlocks.count,
        aiCommonStepsHtml: answerBlocks.commonStepsHtml,
        stepsHtml: (Array.isArray(steps) ? steps : []).map((s, i) => MR.toRichText(/^第\d+题/.test(s) ? s : (i + 1) + '. ' + s)),
        ocrText: (r.ocrText || '').trim(),
        kps: Array.isArray(r.knowledge) ? r.knowledge.filter(Boolean).slice(0, 5) : []
      });
    } catch (e) {
      if (this._unloaded) return;
      Log.error('搜题失败', e);
      wx.showModal({ title: '解析失败', content: friendly(e), showCancel: false });
      this.setData({ phase: 'idle' });
    }
  },

  previewPhoto() {
    const url = this.data.photo;
    if (url) wx.previewImage({ current: url, urls: [url] });
  },

  // 再拍一题 → 回取景
  again() {
    this._last = null;
    this.setData({
      phase: 'idle', photo: '', answerHtml: '', explainHtml: '', aiBlocks: [], aiMultiCount: 0, stepsHtml: [],
      ocrText: '', kps: [], saved: false
    });
  },

  // 加入错题本：存进专属「拍照解题」本（幂等建本）+ 挂已拿到的 AI 答案，不二次调 AI
  async saveToBook() {
    if (this.data.saved || this._saving) return;
    if (!this._last || !this._last.fileID) { wx.showToast({ title: '请先拍题解析', icon: 'none' }); return; }
    if (!Access.ensureAccess()) return;
    this._saving = true;
    wx.showLoading({ title: '加入中…', mask: true });
    try {
      const r = this._last.r || {};
      // 幂等建/复用「拍照解题」本（bookOps 三元 name+subject+grade 去重）
      const cr = await C.call('bookOps', { op: 'add', name: '拍照解题', subject: '', grade: '' });
      const bookId = cr && (cr._id || cr.id);
      if (!bookId) throw new Error((cr && cr.msg) || '错题本创建失败');
      // 存题（整图一题，无裁剪）
      const add = await C.call('addWrong', {
        bookId, imageFileID: this._last.fileID, source: '拍照解题',
        title: (r.title || '').slice(0, 60), rect: { x: 0, y: 0, w: 0, h: 0 }
      });
      const id = add && add.id;
      if (!id) throw new Error((add && add.msg) || '保存失败');
      // 挂 AI 答案（口径同 detail.js aiAnalyze 写库）
      const aiKps = Array.isArray(r.knowledge) ? r.knowledge.filter(Boolean).slice(0, 5) : [];
      const patch = {
        aiAnswer: r.answer, aiExplain: r.explain, aiHint: r.explain,
        aiSteps: r.steps, aiPlan: r.plan, aiQuestionCount: r.questionCount || 0,
        knowledge: r.knowledge, ocrText: r.ocrText,
        aiModelAgreement: 'single',
        aiVisionAnswer: '',
        aiComparisonNote: '',
        aiNeedsReview: !!r.needsReview
      };
      if (aiKps.length) patch.knowledgePoints = aiKps;
      if (r.questionType) patch.questionType = r.questionType;
      try { await C.call('updateWrong', { id, patch }); } catch (_) { /* 挂答案失败不影响已入库的题 */ }
      C.call('bookOps', { op: 'syncCount', id: bookId }).catch(() => {});
      wx.hideLoading();
      this._saving = false;
      this.setData({ saved: true });
      wx.showToast({ title: '已加入拍照解题本' });
    } catch (e) {
      wx.hideLoading();
      this._saving = false;
      Log.warn('加入错题本失败', e);
      wx.showToast({ title: friendly(e) || '加入失败，请重试', icon: 'none' });
    }
  }
});
