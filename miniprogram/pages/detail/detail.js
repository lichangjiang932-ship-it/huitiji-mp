const C = require('../../utils/cloud.js');
const AISolve = require('../../utils/ai-solve.js');
const { friendly } = require('../../utils/err-msg.js');
const Img = require('../../utils/image-cache.js');
const G = require('../../utils/grade-state.js');
const Log = require('../../utils/log.js');
const { SUBJECTS: SUBJECTS_WHITELIST, QUESTION_TYPES } = require('../../utils/constants.js');
const _kd = require('../../utils/knowledge-data.js');
const Access = require('../../utils/access.js');
const R = require('../../utils/routes.js');
const ERROR_TYPES = _kd.ERROR_TYPES;
const DIFFICULTY_LEVELS = _kd.DIFFICULTY_LEVELS;
// audit4 P2-6: errorNameOf 统一从 knowledge-data 取，避免重复定义。
const errorNameOf = _kd.errorNameOf;
// AI 长文本单独成支（data.ai），与 data.item（元信息）分开下发。
// 切题时 item 里的 aiExplain/aiSteps 等数 KB 文本会随整个 item 重复过 IPC，
// 拆开后：切题只下发 meta，AI 文本按需（讲题返回 / 首屏已有）单独下发。
function aiBranchOf(it) {
  if (!it) return { answer: '', explain: '', steps: [], plan: [], modelAgreement: '', needsReview: false, comparisonNote: '', ocrText: '' };
  return {
    answer: it.aiAnswer || '',
    explain: it.aiExplain || '',
    steps: it.aiSteps || [],
    plan: it.aiPlan || [],
    modelAgreement: it.aiModelAgreement || '',
    needsReview: !!it.aiNeedsReview,
    comparisonNote: it.aiComparisonNote || '',
    ocrText: it.ocrText || ''
  };
}

const _rs = require('../../utils/review-scheduler.js');
const refreshReviewPlan = _rs.refreshReviewPlan;
const Mastery = require('../../utils/mastery.js');
const FM = require('../../utils/format-math.js');
const MR = require('../../utils/math-render.js');
const Streak = require('../../utils/streak.js');
const LocalWrong = require('../../utils/local-wrong.js');
// 分类归档（快速记录题补选科目/年级后归入对应本）：
//   GT.defaultBookName —— 与录题主链路 save-pipeline.ensureDefaultBook 同一书名公式，保证幂等命中同一本
//   prettyBookName     —— 归档成功 toast 展示美化本名
const GT = require('../preview/helpers/grade-text.js');
const { prettyBookName } = require('../../utils/book-name.js');
// 图片旋转：复用 print-render 的 offscreen canvas 顺时针 90° 旋转（宽高互换、限长边、jpg 重编码）
const PR = require('../preview/helpers/print-render.js');

// 展示层 helpers（纯函数，已提取到 detail-helpers.js）
// stepsToHtml 已并入 buildAiBlocks：步骤现在挂进各题卡片（blk.stepsHtml），
// 不再需要全局的 aiStepsHtml，故这里不再单独引入。
const { planToHtml, buildAiBlocks } = require('./detail-helpers.js');

// 批次3-P1-11：AI 讲题等待遮罩的阶段文案与进度封顶。
// base 由 utils/ai-solve.js 的 onStage(stage, base) 传入（阶段起点），cap 为动画封顶（不提前到 100%）。
const AI_WAIT_STAGES = {
  vision:   { text: '正在识别题面 (1/2)…',      cap: 0.38 },
  solving:  { text: 'DeepSeek 正在解题 (2/2)…', cap: 0.88 },
  retrying: { text: '首次思考超时，降速重试中…', cap: 0.97 },
  done:     { text: '完成',                      cap: 1 }
};

Page({
  data: {
    id: '',
    item: null,
    showAnswer: true, // K2: 默认展开答案，复习场景快 1 步
    practiced: 0,
    analyzing: false,
    // 原图 / 擦除切换：'erased' 默认看擦除后，'original' 看原图
    imgMode: 'erased',
    originalLocal: '',
    erasedLocal: '',
    erasing: false, // 去手写进行中（按钮显「去手写中…」、防重复点）
    rotating: false, // 旋转进行中（按钮显「旋转中…」、防重复点）
    answerImgLocal: '', // 用户拍的「真实答案」图（本地临时路径，渲染用）
    // K1: 上一道 / 下一道
    siblings: [],     // 全部 id
    curIdx: -1,
    hasPrev: false,
    hasNext: false,
    QUESTION_TYPES,
    questionTypeIdx: -1,
    imgLoadErr: false,
    // ★ 智能教练新增
    errorSheetVisible: false,
    difficultySheetVisible: false,
    // 分类归档选择器（仅快速记录题可见入口）
    classifyVisible: false,
    // subject-picker 初值：年级须用 stem（"高二"而非"高二上"），否则组件 GRADES.indexOf 命中不到、
    // 永远回落到「一年级」。openClassify 时按 gradeBase → 全局当前年级依次兜底填。
    classifySubject: '',
    classifyGrade: '',
    classifyTerm: '',
    ERROR_TYPES,
    DIFFICULTY_LEVELS,
    errorCustom: '', // 自定义错因输入框内容
    masteryLabel: null,
    // AI 出同类题自测：状态机 idle / loading / showing-question / showing-answer
    practiceState: 'idle',
    practiceQ: null,           // { question, answer, explain, questionType }
    practiceSelfDone: false,   // 本题已自评，避免重复落库
    // AI 长文本分支（见 aiBranchOf）：与 item 元信息分开下发
    ai: aiBranchOf(null),
    // 多题分块渲染：[{no, answer, explain}]，单题时一段 no 为空
    aiBlocks: [],
    aiMultiCount: 0,           // >1 时前端显示"共 N 题"提示
    // 批次3-P1-11：AI 讲题等待遮罩（阶段文案 + 进度动画 + 可取消）
    aiWaiting: { visible: false, stage: '', text: '', percent: 0 },
  },
  // buildAiBlocks 已提取到 detail-helpers.js（纯函数，不依赖 this）
  async onLoad(q) {
    // 路由参数 schema 校验：篡改/缺失的 id 不再打到云数据库，
    // 也不再让页面停在无提示的空白态（见 utils/routes.js parseId）。
    const parsed = R.parseId(q, 'id');
    if (!parsed.ok) {
      wx.showToast({ title: parsed.msg, icon: 'none' });
      setTimeout(() => wx.navigateBack(), 800);
      return;
    }
    q = Object.assign({}, q, { id: parsed.id });
    this._loadSeq = 0; // M1: 异步竞态守护序号
    this.setData({ id: q.id, analyzing: false }); // I4: 全新进页必重置 analyzing
    await this._loadItem(q.id);
    // K1: 试图拉同 bookId 的错题用作 siblings
    this._loadSiblings(q.bookId || (this.data.item && this.data.item.bookId) || 'all');
  },
  async _loadItem(id) {
    // M1: 快速切换上一道/下一道时，旧请求晚到不得覆盖新页。
    const seq = (this._loadSeq = (this._loadSeq || 0) + 1);
    await C.ready();
    try {
      const r = await C.db().collection('wrongs').doc(id).get();
      // 旧请求（seq 落后）直接丢弃，避免覆盖更晚发起的加载结果
      if (seq !== this._loadSeq) return;
      const item = r.data;
      const { iso, label } = C.fmtDate(item.createdAt);
      item.createdAt = iso;
      item.dateStr = label;
      const hasErased = !!item.erasedFileID;
      item.localImg = hasErased ? item.erasedFileID : item.imageFileID;
      // ★ 熟练度：统一口径重算（含错因/难度/逾期），档位与进度条宽度保持一致
      const masteryLabel = Mastery.tierOf(item)
      item.mastery = masteryLabel.score
      // 知识点改为 AI 讲题自动标记（写入 knowledgePoints）。存量错题若只有旧的 AI
      // knowledge 字段而无 knowledgePoints，加载时镜像回填用于展示，老数据也能直接看到。
      if ((!item.knowledgePoints || !item.knowledgePoints.length) && Array.isArray(item.knowledge) && item.knowledge.length) {
        item.knowledgePoints = item.knowledge.slice(0, 5)
      }
      // 错因 id → 中文名（meta-row 展示用，避免显示英文 code）
      item.errorTypeName = errorNameOf(item.errorType)
      // AI 公式规范：展示前清洗 LaTeX/乱码（云端存原始，仅展示层清洗）
      item.aiAnswer = FM.format(item.aiAnswer)
      item.aiExplain = FM.format(item.aiExplain)
      item.aiSteps = FM.formatList(item.aiSteps)
      item.aiPlan = FM.formatList(item.aiPlan)
      const ab = buildAiBlocks(item.aiAnswer, item.aiExplain, item.aiQuestionCount, item.aiSteps);
      this.setData({
        id,
        item,
        ai: aiBranchOf(item),
        aiBlocks: ab.blocks,
        aiMultiCount: ab.count,
        aiCommonStepsHtml: ab.commonStepsHtml,
        aiPlanHtml: planToHtml(item.aiPlan),
        practiced: item.practiced || 0,
        originalLocal: '',
        erasedLocal: '',
        figureLocal: '',
        imgMode: hasErased ? 'erased' : 'original',
        questionTypeIdx: Math.max(0, QUESTION_TYPES.indexOf(item.questionType || '')),
        masteryLabel,
        // 切换错题时重置自测练习，避免上一道的题串到这一道
        practiceState: 'idle',
        practiceQ: null,
        practiceSelfDone: false,
      });
      this._hydrateLocalImages(item);
    } catch (e) {
      // 旧请求晚到的错误分支同样丢弃，避免覆盖新页
      if (seq !== this._loadSeq) return;
      const local = LocalWrong.findById(id);
      if (local) {
        local.aiAnswer = FM.format(local.aiAnswer);
        local.aiExplain = FM.format(local.aiExplain);
        local.aiSteps = FM.formatList(local.aiSteps);
        local.aiPlan = FM.formatList(local.aiPlan);
      }
      const ab = buildAiBlocks(local && local.aiAnswer, local && local.aiExplain, local && local.aiQuestionCount, local && local.aiSteps);
      // setData 不接受 undefined, 兜底 null
      this.setData({
        id, item: local || null, ai: aiBranchOf(local), aiBlocks: ab.blocks, aiMultiCount: ab.count,
        aiCommonStepsHtml: ab.commonStepsHtml,
        aiPlanHtml: planToHtml(local && local.aiPlan)
      });
    }
  },
  async _hydrateLocalImages(item) {
    if (!item) return;
    const itemId = item._id || item.id || this.data.id;
    const hasErased = !!item.erasedFileID;
    const [originalLocal, erasedLocal, figureLocal, answerImgLocal] = await Promise.all([
      item.imageFileID ? Img.localOf(item.imageFileID) : Promise.resolve(''),
      hasErased ? Img.localOf(item.erasedFileID) : Promise.resolve(''),
      item.figureFileID ? Img.localOf(item.figureFileID) : Promise.resolve(''),
      item.answerImageFileID ? Img.localOf(item.answerImageFileID) : Promise.resolve('')
    ]);
    if (this.data.id !== itemId) return;
    const localImg = erasedLocal || originalLocal || item.imageFileID || item.tempPath || '';
    this.setData({
      originalLocal,
      erasedLocal,
      figureLocal,
      answerImgLocal,
      item: { ...this.data.item, localImg }
    });
    // 去手写不再自动进行：用户在详情页手动点「去手写」按钮触发（见 doErase / erase-hint 提示条）。
  },
  async _loadSiblings(bookId) {
    const seq = (this._sibSeq = (this._sibSeq || 0) + 1);
    try {
      await C.ready();
      if (seq !== this._sibSeq) return;
      let q = C.db().collection('wrongs');
      if (bookId && bookId !== 'all') {
        q = q.where({ bookId });
      } else {
        const where = G.whereClause();
        if (where) q = q.where(where);
      }
      const rows = await C.getAll(q.orderBy('createdAt', 'desc').field({ _id: true }), 200);
      if (seq !== this._sibSeq) return;
      const ids = rows.map(x => x._id);
      const idx = ids.indexOf(this.data.id);
      this.setData({
        siblings: ids,
        curIdx: idx,
        hasPrev: idx > 0,
        hasNext: idx >= 0 && idx < ids.length - 1
      });
    } catch (e) { /* 脱机不阻断 */ }
  },
  async goPrev() {
    if (!this.data.hasPrev) { wx.showToast({ title: '已是第一道', icon: 'none' }); return; }
    const id = this.data.siblings[this.data.curIdx - 1];
    await this._loadItem(id);
    const idx = this.data.curIdx - 1;
    this.setData({ curIdx: idx, hasPrev: idx > 0, hasNext: true, analyzing: false });
  },
  async goNext() {
    if (!this.data.hasNext) { wx.showToast({ title: '已是最后一道', icon: 'none' }); return; }
    const id = this.data.siblings[this.data.curIdx + 1];
    await this._loadItem(id);
    const idx = this.data.curIdx + 1;
    this.setData({ curIdx: idx, hasPrev: true, hasNext: idx < this.data.siblings.length - 1, analyzing: false });
  },
  // K11: 复制答案到剪贴板
  copyAnswer() {
    const it = this.data.item || {};
    const parts = [];
    if (it.aiAnswer) parts.push('答案：' + it.aiAnswer);
    if (it.aiExplain) parts.push('思路：' + it.aiExplain);
    if (it.aiSteps && it.aiSteps.length) parts.push('步骤：\n' + it.aiSteps.map((s,i) => (i+1)+'. '+s).join('\n'));
    const text = parts.join('\n\n');
    if (!text) { wx.showToast({ title: '还没有答案可复制', icon: 'none' }); return; }
    wx.setClipboardData({ data: text, success: () => wx.showToast({ title: '答案已复制' }) });
  },

  // 复制整份讲解：逐题卡片形态（答案/思路/步骤按题归位），比 copyAnswer 的「三大段」
  // 更适合多题卷面——孩子抄进错题本时能一眼看出哪条属于哪道题。
  copyFullAnswer() {
    const it = this.data.item || {};
    const blocks = this.data.aiBlocks || [];
    const parts = [];
    blocks.forEach((b) => {
      const head = b.no ? `第${b.no}题` : '';
      const seg = [];
      if (b.answer) seg.push(`答案：${b.answer}`);
      if (b.explain) seg.push(`思路：${b.explain}`);
      if (Array.isArray(b.steps) && b.steps.length) {
        seg.push('步骤：\n' + b.steps.map((s, i) => `${i + 1}. ${s}`).join('\n'));
      }
      if (!seg.length) return;
      parts.push(head ? `${head}\n${seg.join('\n')}` : seg.join('\n'));
    });
    const plan = (it.aiPlan && it.aiPlan.length) ? `复习计划：\n${it.aiPlan.map((s, i) => `${i + 1}. ${s}`).join('\n')}` : '';
    if (plan) parts.push(plan);
    const title = it.title ? `${it.title}\n\n` : '';
    const text = title + parts.join('\n\n');
    if (!parts.length) { wx.showToast({ title: '还没有答案可复制', icon: 'none' }); return; }
    wx.setClipboardData({
      data: text,
      success: () => wx.showToast({ title: '完整讲解已复制' }),
      fail: () => wx.showToast({ title: '复制失败，请重试', icon: 'none' })
    });
  },

  back() { wx.navigateBack(); },
  toggleAns() { this.setData({ showAnswer: !this.data.showAnswer }); },

  onImgErr(e) {
    Log.warn('detail 图片加载失败', e && e.detail);
    this.setData({ imgLoadErr: true });
  },
  onImgLoad() {
    if (this.data.imgLoadErr) this.setData({ imgLoadErr: false });
  },
  onImgErrTap() {
    // 重试：清 src 再赋值触发 reload
    const item = this.data.item;
    if (!item) return;
    this.setData({ imgLoadErr: false, 'item.localImg': '' });
    setTimeout(() => {
      this.setData({
        'item.localImg': item.erasedFileID || item.imageFileID || item.tempPath || ''
      });
    }, 50);
  },

  async onPickQuestionType(e) {
    const i = Number(e.detail.value);
    if (!(i >= 0 && i < QUESTION_TYPES.length)) return;
    const qt = QUESTION_TYPES[i];
    const item = this.data.item || {};
    if (item.questionType === qt && item.questionTypeUserSet) return;
    // 编辑类（改题型），过 VIP 门禁
    if (!Access.ensureAccess()) return;
    // 乐观更新 UI（点路径 setData，避免全量 item 走 IPC）
    this.setData({
      'item.questionType': qt,
      'item.questionTypeUserSet': true,
      questionTypeIdx: i
    });
    try {
      const r = await C.call('updateWrong', {
        id: this.data.id,
        patch: { questionType: qt, questionTypeUserSet: true }
      });
      if (!r || r.ok === false) throw new Error((r && r.msg) || '写入失败');
      wx.showToast({ title: '题型已保存', icon: 'success' });
    } catch (err) {
      Log.warn('题型保存失败', err);
      // 回滚
      this.setData({
        'item.questionType': item.questionType || '',
        'item.questionTypeUserSet': item.questionTypeUserSet || false,
        questionTypeIdx: Math.max(0, QUESTION_TYPES.indexOf(item.questionType || ''))
      });
      wx.showToast({ title: '保存失败', icon: 'none' });
    }
  },
  // 原图 / 擦除图 切换
  toggleImgMode() {
    if (!this.data.erasedLocal) {
      wx.showToast({ title: '该错题未做过擦除', icon: 'none' });
      return;
    }
    const next = this.data.imgMode === 'erased' ? 'original' : 'erased';
    const url = next === 'erased' ? this.data.erasedLocal : this.data.originalLocal;
    this.setData({ imgMode: next, 'item.localImg': url });
  },
  // 去手写：对原图调夸克去手写，结果(erasedFileID)存到这条错题并切到去手写图。
  // 用户手动点「去手写」按钮触发（组卷需要带图形的干净题图时再用）；不再自动去手写。
  // 已有擦除图时按钮显「重新去手写」——老错题(切夸克前擦的)可在这里重擦一遍拿干净图。
  // opts.silent 保留兼容静默调用（当前无自动调用方）。
  async doErase(opts) {
    const silent = opts === true || (opts && opts.silent === true);
    if (this.data.erasing) return;
    const item = this.data.item || {};
    const fileID = item.imageFileID;
    if (!fileID) { if (!silent) wx.showToast({ title: '这道题没有可去手写的原图', icon: 'none' }); return; }
    this.setData({ erasing: true });
    if (!silent) wx.showLoading({ title: '去手写中…', mask: true });
    try {
      const r = await C.call('eraseHandwriting', { fileID, wrongId: this.data.id });
      if (!silent) wx.hideLoading();
      if (!r || !r.ok || !r.erasedFileID) {
        this.setData({ erasing: false });
        if (silent) return; // 自动去手写失败：静默，保留手动按钮 + 提示条
        if (r && r.code === 'feature_disabled') {
          wx.showModal({ title: '功能未开启', content: '去手写暂未开放，请稍后再试', showCancel: false });
        } else {
          wx.showToast({ title: friendly(r) || '去手写失败，请重试', icon: 'none' });
        }
        return;
      }
      // 拿到干净图：下载到本地、切到去手写视图，并把 erasedFileID 落到 item（组卷/再次进入都用它）
      const erasedLocal = await Img.localOf(r.erasedFileID);
      this.setData({
        erasing: false,
        erasedLocal,
        imgMode: 'erased',
        'item.erasedFileID': r.erasedFileID,
        'item.localImg': erasedLocal || r.erasedFileID
      });
      if (!silent) {
        // 还没 AI 讲解且这题可能带图 → 轻引导去点 AI 讲题：此时 AI 看的是这张干净图，
        // 能更准地框出几何图形，组卷才能裁出图形贴进去（figureRect 定位的关键前提）。
        if (!this.data.item.aiAnswer) {
          wx.showToast({ title: '去手写完成，可点「AI 讲题」识别图形', icon: 'none', duration: 2200 });
        } else {
          wx.showToast({ title: '去手写完成' });
        }
      }
    } catch (e) {
      if (!silent) wx.hideLoading();
      this.setData({ erasing: false });
      if (!silent) wx.showToast({ title: friendly(e) || '去手写失败，请重试', icon: 'none' });
    }
  },

  // 旋转90°：手动纠正横躺的题图（EXIF 自动转正兜不住的情况）。
  // 转「当前所见」那张（去手写图优先，否则原图）→ 顺时针 90° → 重新上传 → 落对应 fileID。
  // 关键：旋转后必须清 figureRect（它是相对旧方向的裁剪框，组卷据它裁图，不清会裁错），
  // 重跑「AI 讲题」会重新识别。歪了多点几下直到摆正。
  async rotateImage() {
    if (!Access.ensureAccess()) return;
    if (this.data.rotating) return;
    const item = this.data.item || {};
    // 转当前显示的那张：去手写视图且有去手写图 → 转去手写图，写 erasedFileID；否则转原图，写 imageFileID
    const useErased = this.data.imgMode === 'erased' && !!item.erasedFileID;
    const targetFileID = useErased ? item.erasedFileID : item.imageFileID;
    if (!targetFileID) { wx.showToast({ title: '这道题没有可旋转的图', icon: 'none' }); return; }
    const field = useErased ? 'erasedFileID' : 'imageFileID';
    this.setData({ rotating: true });
    wx.showLoading({ title: '旋转中…', mask: true });
    try {
      // 有本地路径直接用，否则先下载（canvas 旋转需要可读的本地图）
      let local = useErased ? this.data.erasedLocal : this.data.originalLocal;
      if (!local) local = await Img.localOf(targetFileID);
      if (!local) throw new Error('图片未就绪，请稍后重试');
      const r = await PR.rotateImage90(local);
      const rotatedPath = r && r.tempFilePath;
      if (!rotatedPath) throw new Error('旋转失败，请重试');
      const newFileID = await C.uploadImage(rotatedPath, 'wrong');
      // 落库：重写对应 fileID，并清空 figureRect/figureSource（旧裁剪框已与新方向错位）
      const patch = { [field]: newFileID, figureRect: null, figureSource: '' };
      const up = await C.call('updateWrong', { id: this.data.id, patch });
      if (!up || up.ok === false) throw new Error((up && up.msg) || '保存失败');
      const newLocal = await Img.localOf(newFileID) || rotatedPath;
      wx.hideLoading();
      this.setData({
        rotating: false,
        [`item.${field}`]: newFileID,
        ...(useErased
          ? { erasedLocal: newLocal, imgMode: 'erased', 'item.localImg': newLocal }
          : { originalLocal: newLocal, ...(this.data.imgMode === 'original' || !this.data.erasedLocal ? { 'item.localImg': newLocal } : {}) }),
        'item.figureRect': null,
        'item.figureSource': ''
      });
      wx.showToast({ title: '已旋转' });
    } catch (e) {
      wx.hideLoading();
      this.setData({ rotating: false });
      Log.warn('旋转失败', e);
      // 云写失败兜底本地副本（照 detail 既有本地兜底风格）
      wx.showToast({ title: friendly(e) || '旋转失败，请重试', icon: 'none' });
    }
  },

  // 拍答案：拍/选一张「真实答案」图，存到这条错题（answerImageFileID）。
  // AI 讲题不一定准，拍下标准答案作权威参考；详情页与组卷答案处都能用。
  async shootAnswer() {
    if (!Access.ensureAccess()) return;
    let chosen;
    try {
      chosen = await new Promise((res, rej) => wx.chooseMedia({
        count: 1, mediaType: ['image'], sourceType: ['album', 'camera'], sizeType: ['compressed'],
        success: res, fail: rej
      }));
    } catch (_) { return; } // 用户取消选图，静默
    const tmp = chosen && chosen.tempFiles && chosen.tempFiles[0] && chosen.tempFiles[0].tempFilePath;
    if (!tmp) return;
    wx.showLoading({ title: '上传中…', mask: true });
    try {
      const fileID = await C.uploadImage(tmp, 'answer');
      const up = await C.call('updateWrong', { id: this.data.id, patch: { answerImageFileID: fileID } });
      if (!up || up.ok === false) throw new Error((up && up.msg) || '保存失败');
      const local = await Img.localOf(fileID);
      wx.hideLoading();
      this.setData({ 'item.answerImageFileID': fileID, answerImgLocal: local || fileID });
      wx.showToast({ title: '答案已保存' });
    } catch (e) {
      wx.hideLoading();
      wx.showToast({ title: friendly(e) || '保存失败，请重试', icon: 'none' });
    }
  },
  // 全屏预览拍的答案图
  previewAnswerImg() {
    const url = this.data.answerImgLocal || (this.data.item && this.data.item.answerImageFileID);
    if (url) wx.previewImage({ urls: [url] });
  },
  // 点击夸克裁出的几何图 → 全屏预览
  previewFigure() {
    const url = this.data.figureLocal;
    if (!url) return;
    wx.previewImage({ current: url, urls: [url] });
  },
  // 点击图片 → 全屏预览(可双指放大、保存到相册)
  previewImage() {
    const it = this.data.item || {};
    const url = it.localImg || it.imageFileID || it.tempPath;
    if (!url) return;
    wx.previewImage({ current: url, urls: [url] });
  },
  async aiAnalyze() {
    // 全功能 VIP 门禁：AI 讲题（云端 aiAnalyzeWrong 有硬闸）
    if (!Access.ensureAccess()) return;
    if (this.data.analyzing) return;
    const item = this.data.item;
    if (!item || !item.imageFileID) {
      wx.showToast({ title: '需要错题图片', icon: 'none' });
      return;
    }
    // 已有 AI 讲解 → 再点会再扣一次今日额度，先确认；不重解就直接展开已有答案，避免误触白白消耗。
    if (item.aiAnswer) {
      const reAnalyze = await new Promise((resolve) => {
        wx.showModal({
          title: '重新解析？',
          content: '这道题已有 AI 讲解，重新解析会消耗一次今日额度。',
          confirmText: '重新解析', cancelText: '看原讲解',
          success: (r) => resolve(!!r.confirm),
          fail: () => resolve(false)
        });
      });
      if (!reAnalyze) { this.setData({ showAnswer: true }); return; }
    }
    this.setData({ analyzing: true });
    // 批次3-P1-11：自定义等待遮罩（阶段文案 + 进度动画 + 可取消），替代原静态 showLoading。
    // 同步调用不可真正中止：取消只在读图/解题阶段间隙生效（见 utils/ai-solve.js 注释）；
    // 已扣额度的处理由云端兜底——vision 未完成超时会退款，已完成则 job 复用不重复扣费。
    // 竞态加固：runId 标识本轮讲题；questionId 锚定本题——await 期间用户可点「停止等待」后
    // 切上/下一题（goPrev/goNext），this.data.id 会变成别的题，旧结果绝不能写过去。
    const runId = (this._aiRunId = (this._aiRunId || 0) + 1);
    const questionId = this.data.id;
    const wait = this._startAiWait(runId);
    const staleRun = () => runId !== this._aiRunId || this.data.id !== questionId;
    try {
      const userGrade = G.currentUserGrade(item.grade);
      // ★ 图形定位：有去手写图就喂去手写图（干净、无手写，AI 框图形更准），
      // 组卷也裁这张图 → figureRect 坐标自洽。用 figureSource 标记相对哪张图，避免与原图坐标混淆。
      const useErased = !!(item.erasedFileID);
      const analyzeFileID = useErased ? item.erasedFileID : item.imageFileID;
      const figureSource = useErased ? 'erased' : 'original';
      const r = await AISolve.analyze(C, {
        fileID: analyzeFileID,
        hint: item.title || '',
        // 已有 OCR 仅辅助 DeepSeek 辨字；冲突时以清晰题图为准。
        questionText: item.ocrText || '',
        userGrade,
        rect: item.rect || null,
        // ★ 若用户拍过「真实答案」图：随题让 AI 比对，一致则服务端把本题打 verified 并入共享题库
        answerFileID: item.answerImageFileID || '',
        id: this.data.id
      }, {
        onStage: (stage, base) => { if (!staleRun()) wait.stage(stage, base); },
        isCancelled: () => !!this._aiWaitCancelled || staleRun()
      });
      wait.stop();
      // 旧一轮晚到（已切题或已重新发起讲题）：结果不展示、不写库。
      // 云端侧：若解题已成功，结果已由服务端写进原题记录，不丢数据；
      // 若仍同步等待中，云端超时兜底会退款，均无需前端处理。
      if (staleRun()) { this.setData({ analyzing: false }); return; }
      if (r && r.pipelineVersion) {
        Log.info('AI pipeline', r.pipelineVersion, r.requestedSolverModel || r.model || '');
      }
      if (!r || !r.ok) {
        Log.warn('AI 解析失败', r);
        // 用户主动取消：轻提示即可（额度/任务由云端兜底，见 utils/ai-solve.js 注释）
        if (r && r.code === 'cancelled') {
          wx.showToast({ title: '已停止等待，稍后重试可继续', icon: 'none', duration: 3000 });
          this.setData({ analyzing: false });
          return;
        }
        // 优先用 enum errCode/msg 走友好映射；可重试错误给「重试」按钮（重试复用 jobId 不重复扣费）
        const friendlyMsg = friendly(r || 'AI 解析失败');
        wx.showModal({
          title: 'AI 解析失败',
          content: friendlyMsg,
          confirmText: '重试',
          cancelText: '取消',
          success: (res) => {
            this.setData({ analyzing: false });
            if (res.confirm) this.aiAnalyze();
          }
        });
        return;
      }
      const truncate = (s, max = 50 * 1024) => {
        if (typeof s !== 'string') return s;
        if (s.length <= max) return s;
        return s.slice(0, max) + '\n…（内容过长已截断）';
      };
      // 2026-06-12: 知识点改由 AI 讲题自动标记（取消手动 knowledge-picker）。
      // AI 返回的知识点同步写入 knowledgePoints —— 这是全项目通用字段
      // （错题列表内联、知识点筛选、导出都读它），详情页顶部只读展示它。
      const aiKps = Array.isArray(r.knowledge) ? r.knowledge.filter(Boolean).slice(0, 5) : [];
      const patch = {
        aiAnswer: truncate(r.answer), aiExplain: truncate(r.explain),
        aiSteps: truncate(r.steps), aiPlan: r.plan,
        aiQuestionCount: r.questionCount || 0,
        knowledge: r.knowledge,
        ocrText: r.ocrText,
        aiModelAgreement: r.modelAgreement || 'unsure',
        aiVisionAnswer: truncate(r.visionAnswer || ''),
        aiComparisonNote: truncate(r.comparisonNote || '', 1000),
        aiNeedsReview: !!r.needsReview
      };
      // 仅当 AI 真返回了知识点才覆盖，避免空结果抹掉历史标记
      if (aiKps.length) patch.knowledgePoints = aiKps;
      // AI 识别出的图形包围盒 + 它相对哪张图（erased/original）：组卷据此裁对应图贴图。
      // 放进 patch 让云写 / 本地兜底 / item 内存态三者一致（无图时不写，避免抹掉历史 figureRect）。
      if (r.figureRect) { patch.figureRect = r.figureRect; patch.figureSource = figureSource; }
      // AI 判定出的学科仅在白名单内才覆盖，避免被"高等数学"等越界值干扰。
      // 云端 updateWrong 的 subject 分支会用同一份 SUBJECTS 再过滤一次（双保险），
      // 所以这里放行的值一定落得了库——不再出现「本地看着改了、刷新打回原样」。
      if (r.subject && SUBJECTS_WHITELIST.indexOf(r.subject) >= 0 && r.subject !== item.subject) {
        patch.subject = r.subject;
      }
      // 标题空时才补，不覆盖用户手写的 label
      if (r.title && !item.title) {
        patch.title = r.title;
      }
      // AI 尽力而为判定的错因：仅在用户没手设过错因时补（喂学情分析的错因分布），绝不覆盖用户判断
      if (r.errorType && !(item && item.errorType)) {
        patch.errorType = r.errorType;
      }
      try {
        const wr = await C.call('updateWrong', {
          id: this.data.id,
          patch: {
            aiAnswer: patch.aiAnswer,
            aiExplain: patch.aiExplain,
            aiSteps: patch.aiSteps,
            aiPlan: patch.aiPlan,
            aiQuestionCount: patch.aiQuestionCount,
            knowledge: patch.knowledge,
            aiHint: r.explain,
            tags: r.knowledge,
            aiModelAgreement: patch.aiModelAgreement,
            aiVisionAnswer: patch.aiVisionAnswer,
            aiComparisonNote: patch.aiComparisonNote,
            aiNeedsReview: patch.aiNeedsReview,
            ...(aiKps.length ? { knowledgePoints: aiKps } : {}),
            ocrText: patch.ocrText,
            ...(patch.subject ? { subject: patch.subject } : {}),
            ...(patch.title ? { title: patch.title } : {}),
            // 用户手动设过的 questionType 不被 AI 覆盖
            ...(r.questionType && !(item && item.questionTypeUserSet) ? { questionType: r.questionType } : {}),
            // AI 错因仅在用户未手设时补（verified/answerMatch 由 aiAnalyzeWrong 服务端权威写库，前端不写）
            ...(patch.errorType ? { errorType: patch.errorType } : {}),
            // AI 识别出的图形包围盒（相对 AI 所看那张图的归一化坐标）：组卷据 figureSource 裁对应图、把图形贴文字下方。无图为 null
            ...(patch.figureRect ? { figureRect: patch.figureRect, figureSource: patch.figureSource } : {})
          }
        });
        // 业务拒绝（限流/非本人/注销中）同样要走本地兜底，不能把 {ok:false} 当成功静默丢附属字段
        if (!wr || wr.ok === false) throw new Error((wr && wr.code) || 'update_failed');
      } catch (e) {
        // 云写失败 → 同步补本地副本，下次进页从本地 fallback 读到 AI 结果
        // 注：此处保留内联 setStorageSync，静态守护 f-alpha-security F2 以源码字面量
        //     校验「AI 解析云写失败补本地 wrongList」这条安全兜底（禁区：不改测试预期）。
        try {
          const list = LocalWrong.readAll();
          const idx = list.findIndex(x => (x._id || x.id) === this.data.id);
          if (idx > -1) {
            list[idx] = {
              ...list[idx],
              ...patch,
              aiHint: r.explain,
              tags: r.knowledge,
              updatedAt: Date.now()
            };
            wx.setStorageSync('wrongList', list);
          }
        } catch (e2) { /* 本地也失败只能认 */ }
        wx.showToast({ title: '网络异常，AI 答案暂存在本机，建议联网后重新解析', icon: 'none', duration: 3000 });
      }
      // 将 patch 展平为点路径，全量 item setData 会把 10+ KB 文本走 IPC
      const patchSet = {};
      Object.keys(patch).forEach(k => { patchSet['item.' + k] = patch[k]; });
      // 展示前清洗公式（云端存原始，展示层规范）
      patchSet['item.aiAnswer'] = FM.format(patch.aiAnswer);
      patchSet['item.aiExplain'] = FM.format(patch.aiExplain);
      patchSet['item.aiSteps'] = FM.formatList(patch.aiSteps);
      patchSet['item.aiPlan'] = FM.formatList(patch.aiPlan);
      const ab = buildAiBlocks(patchSet['item.aiAnswer'], patchSet['item.aiExplain'], r.questionCount, patchSet['item.aiSteps']);
      // ★ 答案比对结果即时反映到 UI 徽章（verified 已由服务端写库，这里同步本地副本）
      patchSet['item.verified'] = !!r.verified;
      patchSet['item.answerMatch'] = r.answerMatch || '';
      // AI 补了错因时，同步算出中文名，否则错因行会显示英文 id（errorTypeName 只在 _loadItem 算过一次）
      if (patch.errorType) patchSet['item.errorTypeName'] = errorNameOf(patch.errorType);
      // ai 分支同步（点路径下发，避免整支替换）
      patchSet['ai.answer'] = patchSet['item.aiAnswer'] || '';
      patchSet['ai.explain'] = patchSet['item.aiExplain'] || '';
      patchSet['ai.steps'] = patchSet['item.aiSteps'] || [];
      patchSet['ai.plan'] = patchSet['item.aiPlan'] || [];
      patchSet['ai.modelAgreement'] = patch.aiModelAgreement || '';
      patchSet['ai.needsReview'] = !!patch.aiNeedsReview;
      patchSet['ai.comparisonNote'] = patch.aiComparisonNote || '';
      if (patch.ocrText !== undefined) patchSet['ai.ocrText'] = patch.ocrText || '';
      this.setData({
        ...patchSet,
        aiBlocks: ab.blocks,
        aiMultiCount: ab.count,
        aiCommonStepsHtml: ab.commonStepsHtml,
        aiPlanHtml: planToHtml(patchSet['item.aiPlan']),
        showAnswer: true,
        analyzing: false
      });
      // 比对反馈：一致→提示核对通过（入库后台静默，不告知用户）；不一致→提示人工确认
      if (r.answerMatch === 'match') wx.showToast({ title: '与标准答案一致' });
      else if (r.answerMatch === 'mismatch') wx.showToast({ title: '解析完成（AI 答案与上传答案不一致，请人工确认）', icon: 'none', duration: 2600 });
      else wx.showToast({ title: r.truncated ? '解析完成，内容可能不完整' : 'DeepSeek 解析完成', icon: 'none' });
    } catch (e) {
      wait.stop();
      Log.error('AI 调用失败', e);
      wx.showModal({
        title: 'AI 调用失败',
        content: friendly(e),
        showCancel: false
      });
      this.setData({ analyzing: false });
    }
  },
  // 批次3-P1-11：启动 AI 讲题等待遮罩（阶段文案 + 进度动画）。返回 { stage, stop }。
  // stage(stageName, basePct)：切换阶段并设定动画起点；stop()：关闭遮罩并清理定时器。
  // runId 绑定发起轮次：新一轮 _startAiWait 会清掉旧定时器并接管遮罩，旧轮 stage/stop 不再驱动 UI。
  _startAiWait(runId) {
    if (this._aiWaitTimer) { clearInterval(this._aiWaitTimer); this._aiWaitTimer = null; }
    this._aiWaitRunId = runId;
    this._aiWaitCancelled = false;
    const isCurrent = () => runId === this._aiWaitRunId;
    const wait = {
      stage: (stage, basePct) => {
        if (!isCurrent()) return; // 旧轮次晚到的阶段回调不覆盖新遮罩
        this._aiWaitStage = stage;
        this._aiWaitStageBase = typeof basePct === 'number' ? basePct : 0;
        const conf = AI_WAIT_STAGES[stage] || AI_WAIT_STAGES.vision;
        this.setData({
          aiWaiting: {
            visible: true, stage,
            text: conf.text,
            percent: Math.min(99, Math.max(1, Math.round(this._aiWaitStageBase * 100)))
          }
        });
      },
      stop: () => {
        if (!isCurrent()) return; // 旧轮次的 stop 不得关掉新一轮的遮罩
        if (this._aiWaitTimer) { clearInterval(this._aiWaitTimer); this._aiWaitTimer = null; }
        this._aiWaitCancelled = false;
        this.setData({ aiWaiting: { visible: false, stage: '', text: '', percent: 0 } });
      }
    };
    // 进度动画：每 600ms 推进 2%，封顶当前阶段 cap——阶段内缓慢爬升，完成前不会到 100%。
    this._aiWaitTimer = setInterval(() => {
      const cur = this.data.aiWaiting;
      if (!cur || !cur.visible) return;
      const conf = AI_WAIT_STAGES[this._aiWaitStage] || AI_WAIT_STAGES.vision;
      const next = Math.min((cur.percent || 0) + 2, Math.round(conf.cap * 100));
      if (next !== cur.percent) this.setData({ 'aiWaiting.percent': next });
    }, 600);
    wait.stage('vision', 0.08);
    return wait;
  },
  // 批次3-P1-11：取消等待。同步调用不可真正中止，置取消标记后 ai-solve.js 在阶段间隙返回
  // cancelled；云端对已扣额度自动兜底（超时退款 / vision job 复用），见 utils/ai-solve.js 注释。
  onCancelAiWait() {
    if (!this.data.aiWaiting || !this.data.aiWaiting.visible) return;
    this._aiWaitCancelled = true;
    if (this._aiWaitTimer) { clearInterval(this._aiWaitTimer); this._aiWaitTimer = null; }
    this.setData({ aiWaiting: { visible: false, stage: '', text: '', percent: 0 } });
    wx.showToast({ title: '正在停止等待…', icon: 'none' });
  },
  noop() {},
  onUnload() {
    // 退出页面：清定时器 + 让旧轮次回调全部失效（staleRun 双条件中的 runId 检查兜底）
    if (this._aiWaitTimer) { clearInterval(this._aiWaitTimer); this._aiWaitTimer = null; }
    this._aiWaitRunId = (this._aiWaitRunId || 0) + 1;
  },
  async _recordPractice(correct) {
    const item = this.data.item || {}
    // ★ 智能教练：用艾宾浩斯调度器计算下次复习
    const review = refreshReviewPlan(item, correct)
    // 用练习后的完整状态算档位（含「练 ≥2 次但最近仍错 → 封顶基本懂」修正）
    const masteryLabel = Mastery.tierOf({
      ...item,
      practiced: review.practiced,
      mastery: review.mastery,
      nextReviewAt: review.nextReviewAt,
      lastCorrect: !!correct,
    })
    const patch = {
      lastPracticeAt: Date.now(),
      lastCorrect: !!correct,
      lastReviewedAt: review.lastReviewedAt,
      nextReviewAt: review.nextReviewAt,
      mastery: review.mastery,
      reviewIntervalIndex: review.reviewIntervalIndex,
      practiced: review.practiced,
    }
    this.setData({
      practiced: review.practiced,
      masteryLabel,
      'item.practiced': review.practiced,
      'item.mastery': review.mastery,
      'item.nextReviewAt': review.nextReviewAt,
      'item.reviewIntervalIndex': review.reviewIntervalIndex,
      'item.lastReviewedAt': review.lastReviewedAt,
      'item.lastPracticeAt': patch.lastPracticeAt,
      'item.lastCorrect': patch.lastCorrect,
    })
    try {
      const r = await C.call('updateWrong', {
        id: this.data.id,
        patch
      });
      // call() 对 {ok:false} 不抛错；显式判定，否则 rate_limited 等会被当成功而静默丢失
      if (!r || r.ok === false) throw new Error((r && r.msg) || '写入失败');
    } catch (e) {
      LocalWrong.updateById(this.data.id, (it) => {
        it.practiced = review.practiced;
        it.mastery = review.mastery;
        it.nextReviewAt = review.nextReviewAt;
        it.lastPracticeAt = patch.lastPracticeAt;
        it.lastReviewedAt = review.lastReviewedAt;
        it.reviewIntervalIndex = review.reviewIntervalIndex;
        it.lastCorrect = patch.lastCorrect;
        return it;
      });
    }

    // ★ 学习激励：记录练习
    Streak.recordPractice()
    // ★ 完全掌握徽章：某题「会了」累计达 5 次才解锁
    if (correct && review.practiced >= 5) Streak.recordMastered()

    const intervalDays = [1, 3, 7, 15, 30][Math.min(review.reviewIntervalIndex, 4)]
    // ★ 反馈：按统一熟练度档位给文案 + 振动（无 emoji，与全站一致）
    if (correct && masteryLabel.index >= 3) {
      wx.vibrateShort && wx.vibrateShort({ type: 'medium' })
      wx.showToast({ title: `${masteryLabel.label} · ${intervalDays}天后复习`, icon: 'none', duration: 2000 })
    } else if (correct) {
      wx.vibrateShort && wx.vibrateShort({ type: 'light' })
      wx.showToast({ title: `进步中 · ${masteryLabel.label} ${review.mastery}%`, icon: 'none' })
    } else {
      wx.showToast({ title: `${masteryLabel.label} · 明天再复习这道`, icon: 'none' })
    }
  },
  markCorrect() { if (!this._practicing) { this._practicing = true; this._recordPractice(true).finally(() => { this._practicing = false; }); } },
  markWrong() { if (!this._practicing) { this._practicing = true; this._recordPractice(false).finally(() => { this._practicing = false; }); } },
  // 兼容旧入口
  practice() { if (!this._practicing) { this._practicing = true; this._recordPractice(true).finally(() => { this._practicing = false; }); } },

  // ===== AI 出同类题 · 自测练习 =====
  // 讲解出现后才显示入口；点「出道同类题测我」→ 云函数 op:'practice' 出 1 道新题。
  async genPractice() {
    // 全功能 VIP 门禁：AI 举一反三（云端硬闸兜底）
    if (!Access.ensureAccess()) return;
    if (this.data.practiceState === 'loading') return;
    const item = this.data.item;
    if (!item) return;
    this.setData({ practiceState: 'loading' });
    wx.showLoading({ title: 'AI 出题中...' });
    try {
      const userGrade = G.currentUserGrade(item.grade);
      const r = await C.call('aiAnalyzeWrong', {
        op: 'practice',
        wrongId: item._id || this.data.id,   // 后端按此校验归属：只为本人错题出同类题
        knowledge: (item.knowledge && item.knowledge.length ? item.knowledge : item.knowledgePoints) || [],
        questionType: item.questionType || '',
        subject: item.subject || '',
        userGrade,
        stem: item.ocrText || item.title || ''
      });
      wx.hideLoading();
      if (!r || !r.ok) {
        Log.warn('AI 出题失败', r);
        wx.showModal({ title: 'AI 出题失败', content: friendly(r || 'AI 出题失败'), showCancel: false });
        this.setData({ practiceState: this.data.practiceQ ? 'showing-answer' : 'idle' });
        return;
      }
      this.setData({
        practiceState: 'showing-question',
        practiceSelfDone: false,
        practiceQ: {
          question: FM.format(r.question),
          answer: FM.format(r.answer),
          explain: FM.format(r.explain),
          questionHtml: MR.toRichText(FM.format(r.question)),
          answerHtml: MR.toRichText(FM.format(r.answer)),
          explainHtml: MR.toRichText(FM.format(r.explain)),
          questionType: r.questionType || ''
        }
      });
    } catch (e) {
      wx.hideLoading();
      Log.error('AI 出题调用失败', e);
      wx.showModal({ title: 'AI 出题失败', content: friendly(e), showCancel: false });
      this.setData({ practiceState: this.data.practiceQ ? 'showing-answer' : 'idle' });
    }
  },
  // 「再来一道」：复用 genPractice 重新出题（扣下一配额）
  regenPractice() { this.genPractice(); },
  // 「看答案」：展开答案+解析，露出自评二选一
  revealPracticeAnswer() {
    if (!this.data.practiceQ) return;
    this.setData({ practiceState: 'showing-answer' });
  },
  // 自评落库（复用 updateWrong）：
  //   我会了 → practiced+1 + lastCorrect:true（mastery 由 calculateMastery 自动反映）
  //   还不会 → 仅 lastCorrect:false，不加 practiced，避免虚高 mastery
  selfGotIt() { this._selfEvalPractice(true); },
  selfNotYet() { this._selfEvalPractice(false); },
  async _selfEvalPractice(correct) {
    if (this.data.practiceSelfDone) return;
    const item = this.data.item || {};
    this.setData({ practiceSelfDone: true });
    const now = Date.now();
    const review = refreshReviewPlan(item, correct)
    const masteryLabel = Mastery.tierOf({
      ...item,
      practiced: review.practiced,
      mastery: review.mastery,
      nextReviewAt: review.nextReviewAt,
      lastCorrect: !!correct,
    })
    const patch = {
      practiced: review.practiced,
      lastCorrect: !!correct,
      lastPracticeAt: now,
      lastReviewedAt: review.lastReviewedAt,
      nextReviewAt: review.nextReviewAt,
      mastery: review.mastery,
      reviewIntervalIndex: review.reviewIntervalIndex,
    }
    this.setData({
      practiced: review.practiced,
      masteryLabel,
      'item.practiced': review.practiced,
      'item.mastery': review.mastery,
      'item.lastCorrect': patch.lastCorrect,
      'item.lastPracticeAt': now,
      'item.nextReviewAt': review.nextReviewAt,
      'item.reviewIntervalIndex': review.reviewIntervalIndex,
      'item.lastReviewedAt': review.lastReviewedAt,
    });
    try {
      const r = await C.call('updateWrong', { id: this.data.id, patch });
      if (!r || r.ok === false) throw new Error((r && r.msg) || '写入失败');
    } catch (e) {
      Log.warn('自评落库失败', e);
      LocalWrong.updateById(this.data.id, (it) => ({ ...it, ...patch, updatedAt: now }));
    }
    wx.showToast({ title: correct ? '已记录：会了' : '已记录：继续练', icon: 'none' });
  },
  remove() {
    wx.showModal({
      title: '删除错题',
      content: '确定删除这道错题吗？',
      confirmColor: '#e3504e',
      success: async (r) => {
        if (!r.confirm) return;
        // callOk：云端返回 {ok:false}（限流/非本人/注销中/云文件删不掉）必须当失败。
        // 原来两条路径（{ok:false} 与真异常）都静默 navigateBack，用户看不到任何反馈；
        // 异常分支还把本地副本删了而云端仍在，形成「本地已删 / 云端仍在」的不一致。
        try {
          await C.callOk('delWrong', { id: this.data.id });
        } catch (e) {
          Log.warn('[detail] 删除错题失败', e);
          wx.showModal({ title: '删除失败', content: friendly(e) || '云端删除失败，请稍后重试', showCancel: false });
          return;
        }
        LocalWrong.removeById(this.data.id);
        wx.showToast({ title: '已删除', icon: 'success' });
        setTimeout(() => wx.navigateBack(), 400);
      }
    });
  },
  // 知识点已改为 AI 讲题自动标记（写入 knowledgePoints），不再手动选取——
  // openKpPicker/onKpChange 及 knowledge-picker 组件已移除。
  // ★ 错因选择（编辑类，过 VIP 门禁；拦在打开面板前，避免乐观更新后云端静默拒写）
  openErrorSheet() { if (!Access.ensureAccess()) return; this.setData({ errorSheetVisible: true }) },
  closeErrorSheet() { this.setData({ errorSheetVisible: false }) },
  onErrorPick(e) {
    const errorType = e.currentTarget.dataset.id
    this._saveErrorType(errorType)
  },
  // 自定义错因：预设不够用时自己写。后端 errorType 存自由文本(cleanString 30)、
  // errorNameOf 未命中预设 id 时原样回显中文，所以自定义串能正常保存+显示。
  onErrorCustomInput(e) { this.setData({ errorCustom: e.detail.value }) },
  onErrorCustomSave() {
    const errorType = (this.data.errorCustom || '').trim()
    if (!errorType) return
    this._saveErrorType(errorType)
    this.setData({ errorCustom: '' })
  },
  // 错因落库共用路径（预设/自定义同源）：乐观更新 + updateWrong 回写，失败仅告警。
  async _saveErrorType(errorType) {
    this.setData({
      errorSheetVisible: false,
      'item.errorType': errorType,
      'item.errorTypeName': errorNameOf(errorType)
    })
    try {
      await C.call('updateWrong', { id: this.data.id, patch: { errorType } })
    } catch (e) { Log.warn('错因保存失败', e) }
  },
  // ★ 难度选择（编辑类，过 VIP 门禁）
  openDiffSheet() { if (!Access.ensureAccess()) return; this.setData({ difficultySheetVisible: true }) },
  closeDiffSheet() { this.setData({ difficultySheetVisible: false }) },
  async onDiffPick(e) {
    const difficulty = Number(e.currentTarget.dataset.v)
    this.setData({ difficultySheetVisible: false, 'item.difficulty': difficulty })
    try {
      await C.call('updateWrong', { id: this.data.id, patch: { difficulty } })
    } catch (e) { Log.warn('难度保存失败', e) }
  },

  // ===== 分类归档（快速记录题专属）=====
  // 快速记录本(source='试题提取')的题没有科目/年级。这里补选后：
  //   bookOps add 幂等建/复用《<科目><年级>错题试卷》本 → moveWrong 把题移进去。
  // moveWrong 会从目标本继承 subject/grade/gradeBase/term（云端「本子为准」，与 addWrong 同源），
  // 所以归档后题目带上正确科目/年级，不再被年级筛选隐藏。归属类字段禁走 updateWrong，故必须走 moveWrong。
  openClassify() {
    if (!Access.ensureAccess()) return;
    // 计算 picker 初值（与录题流 flow.fetchPickerDefaults 同源）：
    //   年级 = 本题 gradeBase（stem，picker 能命中）→ 缺省回退全局当前年级的 stem。
    //   本题 subject 若是兜底的「其他」不预选，让用户主动选真实科目。
    const item = this.data.item || {};
    let grade = item.gradeBase || '';
    let term = item.term || '';
    if (!grade) {
      const parsed = GT.parseGradeFreeText(G.getGrade());
      grade = parsed.grade;
      term = parsed.term;
    }
    this.setData({
      classifySubject: (item.subject && item.subject !== '其他') ? item.subject : '',
      classifyGrade: grade,
      classifyTerm: term,
      classifyVisible: true
    });
  },
  closeClassify() { this.setData({ classifyVisible: false }) },
  async onClassifyPick(e) {
    if (this._classifying) return;
    const { subject, grade, term } = e.detail || {};
    if (!subject) { wx.showToast({ title: '请选择科目', icon: 'none' }); return; }
    this._classifying = true;
    this.setData({ classifyVisible: false });
    wx.showLoading({ title: '归档中…', mask: true });
    try {
      const gm = G.normalizeGradeMeta(grade, term);
      const name = GT.defaultBookName(subject, gm.grade);
      // 建/复用目标本（三元 name+subject+grade 幂等去重，不会新建重复本）
      const cr = await C.call('bookOps', {
        op: 'add',
        name,
        subject,
        subjects: [subject],
        grade: gm.grade,
        gradeBase: gm.gradeBase,
        term: gm.term
      });
      const bookId = cr && (cr._id || cr.id);
      if (!bookId) throw new Error((cr && cr.msg) || '错题本创建失败');
      // 移入目标本：moveWrong 同时把目标本的科目/年级继承到本题
      const mv = await C.call('moveWrong', { ids: [this.data.id], targetBookId: bookId });
      if (!mv || mv.ok === false) throw new Error((mv && mv.msg) || '归档失败');
      wx.hideLoading();
      wx.showToast({ title: `已归入 ${prettyBookName(name)}`, icon: 'none', duration: 1800 });
      // 归档后本题已不属于快速记录本，返回让 book 页 onShow 重查刷新列表。
      // 不在成功路径重置 _classifying：保持锁定直到离开页面，堵住「toast 期间重复点卡片再归档一次」的窗口。
      // navigateBack 失败（本页是冷启动入口，罕见）才兜底切首页并解锁。
      setTimeout(() => wx.navigateBack({
        fail: () => { this._classifying = false; wx.switchTab({ url: '/pages/home/home', fail: () => {} }); }
      }), 800);
    } catch (err) {
      wx.hideLoading();
      this._classifying = false;
      Log.warn('分类归档失败', err);
      wx.showToast({ title: friendly(err) || '归档失败，请重试', icon: 'none' });
    }
  },

  onShareAppMessage() {
    const it = this.data.item || {};
    const title = it.title ? `错题分享：${it.title}`.slice(0, 30) : '这道题我家娃错了，求指点';
    return { title, path: '/pages/home/home' };
  },
});
