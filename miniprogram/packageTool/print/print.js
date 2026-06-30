const C = require('../../utils/cloud.js');
const Log = require('../../utils/log.js');
const { friendly } = require('../../utils/err-msg.js');
const Streak = require('../../utils/streak.js');
const PaperCache = require('../../utils/paper-cache.js');
const Access = require('../../utils/access.js');

// 组卷预览只显题干：剔除早期提取被并入 ocrText 的学生手写解答
// （如「你的解题过程(部分识别)」），与 generatePaper.stripStudentWork 同口径。
function stripStudentWork(text) {
  const s = String(text || '');
  const i = s.search(/(?:你的|我的|学生)\s*解[题答]|解[题答]过程\s*[（(]\s*部分识别/);
  return (i > 0 ? s.slice(0, i) : s).trim();
}

// 预览题图优先级：去手写图 > 夸克几何图 > 原图（与组卷 PDF pickOwnedImageFileID 同口径）
function previewImageFileID(w) {
  return (w && (w.erasedFileID || w.figureFileID || w.imageFileID)) || '';
}

// 与 generatePaper.isTextOnlyQuestion 同口径：有实质题干 + 非图形依赖题型 + 题干无引用图线索 → 纯文字题，
// 组卷只印 AI 识别的题干文字，不贴图。任何拿不准都返回 false（保留贴图）。
const GRAPHIC_DEPENDENT_TYPES = new Set(['计算', '应用', '解答']);
const FIGURE_REF_RE = /如图|图中|图示|看图|见图|右图|左图|下图|上图|图所示|坐标系|数轴|示意图|阴影|几何|三角形|四边形|平行四边形|梯形|扇形|图象|图像|统计图|条形图|柱状图|折线图|网格图|方格图/;
function isTextOnlyQuestion(w) {
  if (!w) return false;
  const txt = w && w.ocrText ? String(w.ocrText).trim() : '';
  if (txt.length < 10) return false;
  if (GRAPHIC_DEPENDENT_TYPES.has(w.questionType)) return false;
  if (FIGURE_REF_RE.test(txt)) return false;
  return true;
}
// 一道题是否已有 AI 识别的题干
function hasOcr(w) {
  return !!(w && w.ocrText && String(w.ocrText).trim());
}

Page({
  data: {
    paperId: '',
    count: 0,
    copies: 1,
    paper: null,         // 已加载的 paper 记录
    wrongs: [],          // 题目列表
    previewQs: [],       // 实际渲染的前 3 道做预览
    loading: true,

    // 可调整的设置（初值来自上游 settings, 用户在本页可改）
    size: 'A4',
    cols: 1,
    answerPos: '题后',
    showAnswer: true,
    withScoreLine: true,
    withImage: true,   // 默认贴图：去手迹后的干净几何图随题印出（纯文字题由 isTextOnlyQuestion 自动跳过）
    withExplain: false,
    groupByType: true,
    // AI 识别题干：还没识别的题数；识别进行中的进度
    aiPending: 0,
    aiRecognizing: false,
    aiDone: 0,
    aiTotal: 0
  },

  onLoad(q) {
    const count = parseInt(q.count) || 0;
    const copies = parseInt(q.copies) || 1;
    this.setData({ paperId: q.paperId || '', count, copies });
    this.loadPaper();
  },

  async loadPaper() {
    await C.ready();
    let paper = null;
    let wrongs = [];

    // 1. 拉 paper 记录
    if (this.data.paperId) {
      try {
        const r = await C.db().collection('papers').doc(this.data.paperId).get();
        paper = r.data;
        if (paper) PaperCache.merge([paper]);
      } catch (e) {
        const local = PaperCache.get();
        paper = local.find(p => p._id === this.data.paperId) || null;
      }
    }

    // paper 不存在（云端被删 / 本地缓存丢）→ 立即终止，不要继续走 wrongIds 拉全表
    if (!paper) {
      this.setData({ wrongs: [], previewQs: [], loading: false });
      wx.showToast({ title: '试卷不存在或已被删除', icon: 'none' });
      return;
    }

    // 2. 拉错题正文（按 wrongIds，分批 100，拉完后按 wrongIds 原顺序排序）
    if (paper.wrongIds && paper.wrongIds.length) {
      const ids = paper.wrongIds;
      try {
        const _ = C.db().command;
        const buckets = [];
        for (let i = 0; i < ids.length; i += 100) {
          const slice = ids.slice(i, i + 100);
          const r = await C.db().collection('wrongs').where({ _id: _.in(slice) }).get();
          buckets.push(...(r.data || []));
        }
        const map = new Map(buckets.map(w => [w._id, w]));
        wrongs = ids.map(id => map.get(id)).filter(Boolean);
      } catch (e) {
        const local = wx.getStorageSync('wrongList') || [];
        const map = new Map(local.map(w => [w._id || w.id, w]));
        wrongs = ids.map(id => map.get(id)).filter(Boolean);
      }
    }

    // 预览前 3 道：题图(去手写图优先)签临时 URL，预览也「图为主」(和导出的 PDF 一致)，
    // 不再只显文字、不再出现「未提取题文，请查看原图」。
    const previewSrc = wrongs.slice(0, 3).map(w => ({
      ...w,
      qText: stripStudentWork(w.ocrText) || w.title || '',
      // 纯文字题（有 AI 题干、无图形）→ 预览也以文字为主，和 PDF 一致
      textOnly: isTextOnlyQuestion(w),
      _imgFileID: previewImageFileID(w)
    }));
    const fileIDs = [...new Set(previewSrc.map(p => p._imgFileID).filter(Boolean))];
    const urlMap = {};
    if (fileIDs.length) {
      try {
        const tr = await new Promise((res, rej) => wx.cloud.getTempFileURL({ fileList: fileIDs, success: res, fail: rej }));
        (tr.fileList || []).forEach(it => { if (it && it.fileID && it.tempFileURL) urlMap[it.fileID] = it.tempFileURL; });
      } catch (_) { /* 签名失败：预览自动回退文字 */ }
    }
    const previewQs = previewSrc.map(p => ({ ...p, imgUrl: urlMap[p._imgFileID] || '' }));

    // 还没 AI 识别题干、但有图可识别的题数（驱动「AI 识别题干」按钮）
    const aiPending = wrongs.filter(w => !hasOcr(w) && previewImageFileID(w)).length;

    // 3. 合并设置（来自 paper.settings, 没设置则用默认）
    const s = (paper && paper.settings) || {};
    const answerPos = s.answerPos || (s.withAnswer === false ? '不显示' : '题后');
    this.setData({
      paper,
      wrongs,
      previewQs,
      count: paper ? paper.count : this.data.count,
      copies: paper && paper.settings && paper.settings.copies ? paper.settings.copies : this.data.copies,
      size: s.size || 'A4',
      cols: s.cols || 1,
      answerPos,
      showAnswer: answerPos !== '不显示',
      withScoreLine: s.withScoreLine !== false,
      // 默认贴图（去手迹后的干净几何图随题印出）；仅当用户显式关过(存为 false)才不贴。
      withImage: s.withImage !== false,
      withExplain: s.withExplain === true,
      groupByType: s.groupByType !== false,
      aiPending,
      loading: false
    }, () => { this._persistedSig = this._settingsSig(); });
  },

  back() { wx.navigateBack(); },

  // 批量 AI 识别题干：对还没 ocrText 的题逐道调 aiAnalyzeWrong（MiMo 视觉），
  // 提取印刷题干(ocrText) + 题型(questionType) + 答案/解析，写回 wrongs。
  // 之后组卷 PDF 会以清晰文字为主、有图形的题才贴去手写图（generatePaper 已是此口径）。
  async aiRecognize() {
    if (this.data.aiRecognizing) return;
    if (!Access.ensureAccess()) return;
    const targets = (this.data.wrongs || []).filter(w => !hasOcr(w) && previewImageFileID(w));
    if (!targets.length) { wx.showToast({ title: '题干都已识别', icon: 'none' }); return; }

    const ok = await new Promise(res => wx.showModal({
      title: 'AI 识别题干',
      content: `将对 ${targets.length} 道还没识别的题用 AI 提取印刷题干（每题消耗 1 次 AI 额度）。识别后组卷会用清晰文字，有图形的题才贴图。`,
      confirmText: '开始识别',
      success: r => res(r.confirm), fail: () => res(false)
    }));
    if (!ok) return;

    this.setData({ aiRecognizing: true, aiDone: 0, aiTotal: targets.length });
    let done = 0, failed = 0, lastErr = '', aborted = false;
    let idx = 0;
    const worker = async () => {
      while (idx < targets.length && !aborted) {
        const w = targets[idx++];
        try {
          const fileID = previewImageFileID(w);
          const r = await C.call('aiAnalyzeWrong', { fileID, userGrade: w.grade || '' });
          if (r && r.ok) {
            const patch = {};
            const ocr = (r.ocrText && String(r.ocrText).trim()) || '';
            if (ocr) patch.ocrText = ocr;
            if (r.questionType) patch.questionType = r.questionType;
            if (r.answer) patch.aiAnswer = r.answer;
            if (r.explain) { patch.aiExplain = r.explain; patch.aiHint = r.explain; }
            if (Array.isArray(r.steps) && r.steps.length) patch.aiSteps = r.steps;
            if (Array.isArray(r.knowledge) && r.knowledge.length) {
              patch.knowledge = r.knowledge; patch.knowledgePoints = r.knowledge.slice(0, 5);
            }
            if (Object.keys(patch).length) {
              try { await C.call('updateWrong', { id: w._id, patch }); } catch (_) {}
            }
            if (!ocr) failed++;
          } else {
            failed++;
            lastErr = friendly(r);
            // 额度/会员类错误：继续也会全失败，直接收尾
            if (r && (r.code === 'quota_exhausted' || r.code === 'vip_required')) aborted = true;
          }
        } catch (e) {
          failed++;
          lastErr = friendly(e);
          if (/额度|配额|quota/i.test(lastErr)) aborted = true;
        }
        done++;
        this.setData({ aiDone: done });
      }
    };
    const pool = Math.min(2, targets.length);
    await Promise.all(Array.from({ length: pool }, worker));

    this.setData({ aiRecognizing: false });
    // 先存当前设置，再重新拉取 wrongs（已写入 ocrText）→ 预览与 aiPending 刷新，且不丢用户已调的设置
    try { await this.persistSettings(); } catch (_) {}
    await this.loadPaper();
    if (aborted && failed >= done) {
      wx.showModal({ title: '识别未完成', content: lastErr || 'AI 额度可能已用完，请稍后再试', showCancel: false });
    } else {
      const okN = done - failed;
      wx.showToast({ title: failed ? `识别 ${okN} 道，${failed} 道未成功` : '识别完成', icon: 'none' });
    }
  },

  // 设置指纹：用于「没变就不写云端」，省掉每次导出前的冗余往返
  _settingsSig() {
    return JSON.stringify({
      size: this.data.size, cols: this.data.cols, answerPos: this.data.answerPos,
      withScoreLine: this.data.withScoreLine, withImage: this.data.withImage,
      withExplain: this.data.withExplain, groupByType: this.data.groupByType,
      copies: this.data.copies
    });
  },

  setSize(e) { this.setData({ size: e.currentTarget.dataset.v }); },
  setCol(e)  { this.setData({ cols: parseInt(e.currentTarget.dataset.v) }); },
  setAnswer(e) {
    const v = e.currentTarget.dataset.v;
    this.setData({ answerPos: v, showAnswer: v !== '不显示' });
  },
  toggleScoreLine() { this.setData({ withScoreLine: !this.data.withScoreLine }); },
  toggleImage() { this.setData({ withImage: !this.data.withImage }); },
  toggleExplain() { this.setData({ withExplain: !this.data.withExplain }); },
  toggleGroup() { this.setData({ groupByType: !this.data.groupByType }); },
  copiesMinus() { this.setData({ copies: Math.max(1, this.data.copies - 1) }); },
  copiesPlus()  { this.setData({ copies: Math.min(99, this.data.copies + 1) }); },
  onCopiesInput(e) {
    const v = Math.max(1, Math.min(99, Number(e.detail.value) || 1));
    this.setData({ copies: v });
  },

  // 把当前设置回写到 paper 记录, 方便下次直接打印
  async persistSettings() {
    if (!this.data.paperId) return;
    // 设置没变就别写：省掉每次「预览/下载/分享」前的一次云端往返
    const sig = this._settingsSig();
    if (sig === this._persistedSig) return;
    this._persistedSig = sig;
    const settings = {
      size: this.data.size,
      cols: this.data.cols,
      answerPos: this.data.answerPos,
      withAnswer: this.data.answerPos !== '不显示',
      withScoreLine: this.data.withScoreLine,
      withImage: this.data.withImage,
      withExplain: this.data.withExplain,
      groupByType: this.data.groupByType,
      copies: this.data.copies
    };
    try {
      await C.db().collection('papers').doc(this.data.paperId).update({ data: { settings } });
    } catch (e) { /* 离线时仍更新本地镜像 */ }
    PaperCache.update(this.data.paperId, { settings });
  },

  confirmDelete() {
    if (!this.data.paperId) return;
    const title = (this.data.paper && this.data.paper.title) || '这份试卷';
    wx.showModal({
      title: '删除组卷',
      content: `确定删除「${title}」吗？\n会同步清掉云端 PDF 文件，本动作不可恢复。`,
      confirmColor: '#e3504e',
      success: async (r) => {
        if (!r.confirm) return;
        try {
          const rsp = await C.call('delPaper', { id: this.data.paperId });
          if (!rsp || !rsp.ok) throw new Error((rsp && rsp.msg) || '删除失败');
          PaperCache.remove(this.data.paperId);
          wx.showToast({ title: '已删除', icon: 'success' });
          setTimeout(() => wx.navigateBack(), 600);
        } catch (e) {
          wx.showToast({ title: (e && e.message) || '删除失败', icon: 'none' });
        }
      }
    });
  },

  async preview()  { await this.persistSettings(); await this.exportAndAct('preview'); },
  async download() {
    await this.persistSettings();
    if (!this.data.wrongs.length) { wx.showToast({ title: '试卷为空', icon: 'none' }); return; }
    await this.exportAndAct('download');
  },
  async share()    { await this.persistSettings(); await this.exportAndAct('share'); },

  async exportAndAct(mode) {
    // 全功能 VIP 门禁：生成 PDF（generatePaper）云端有硬闸，这里提前拦免得点了才报错
    if (!Access.ensureAccess()) return;
    if (!this.data.paperId) { wx.showToast({ title: '试卷不存在', icon: 'none' }); return; }
    wx.showLoading({ title: '生成 PDF 中...', mask: true });
    let r;
    try {
      r = await C.call('generatePaper', { paperId: this.data.paperId });
    } catch (e) {
      wx.hideLoading();
      wx.showModal({
        title: '生成失败',
        content: '云函数 generatePaper 调用失败。\n' + (e && e.message ? e.message : ''),
        showCancel: false
      });
      return;
    }
    if (!r || !r.ok) {
      wx.hideLoading();
      // font_missing 单独提示, 给具体操作指引
      if (r && r.code === 'font_missing') {
        wx.showModal({
          title: 'PDF 中文字体未配置',
          content: '云端缺中文字体文件，生成的 PDF 无法正常显示。请联系开发者放置 NotoSansSC-Regular.ttf 到云函数后重新部署。',
          showCancel: false
        });
        return;
      }
      wx.showModal({
        title: '生成失败',
        content: friendly(r),
        showCancel: false
      });
      return;
    }
    if (r.fontMissing) {
      // 友情提示, 不阻断
      Log.warn('[generatePaper] 中文字体未配置, PDF 中文将显示为方框。详见 cloudfunctions/generatePaper/fonts/README.md');
    }
    if (!r.fileID) {
      wx.hideLoading();
      wx.showToast({ title: '云函数未返 fileID', icon: 'none' });
      return;
    }
    PaperCache.update(this.data.paperId, { exportFileID: r.fileID });
    // ★ 组卷达人徽章：成功生成一次试卷即解锁（幂等）
    try { Streak.recordCompose(); } catch (_) {}

    // 下载到本地 + wx.openDocument 直接打开
    try {
      const dl = await new Promise((resolve, reject) => {
        wx.cloud.downloadFile({
          fileID: r.fileID,
          success: resolve,
          fail: reject
        });
      });
      wx.hideLoading();
      const filePath = dl.tempFilePath;

      if (mode === 'share') {
        // 分享: 把本地 PDF 暂存 + 给用户提示分享 paperId 给好友 (好友各自下载)
        // 微信小程序的分享对象是页面而非文件, 没办法直接发 PDF 给好友
        wx.showModal({
          title: '分享试卷',
          content: '点"右上角 ⋯" → "发送给朋友" 把本页分享给学生 / 家长, 对方进入后可下载同一份试卷。',
          showCancel: false,
          confirmText: '知道了'
        });
        return;
      }

      // preview / download: 都走 openDocument, 微信内置 PDF 阅读器
      wx.openDocument({
        filePath,
        fileType: 'pdf',
        showMenu: true,  // 右上角菜单可"发送给朋友 / 保存到手机"
        success: () => { /* 用户可以从打开页里的菜单做后续操作 */ },
        fail: (e) => {
          wx.showModal({
            title: '打开失败',
            content: '微信打不开此 PDF。可能是字体或文件格式问题。\n' + (e && e.errMsg || ''),
            showCancel: false
          });
        }
      });
    } catch (e) {
      wx.hideLoading();
      wx.showModal({
        title: '下载失败',
        content: '云存储下载失败, 可能权限未放行。\n请到云开发控制台 → 云存储 → 权限, 把 papers/ 设为"仅创建者可读写"。\n' + (e && e.errMsg || ''),
        showCancel: false
      });
    }
  }
});
