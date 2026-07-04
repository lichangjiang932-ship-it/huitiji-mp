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

// ★ 一张多题照片拆题：与 generatePaper 的 scanQuestionMarkers / sliceByMarkers /
// splitRecordIntoQuestions 【字节一致】(mp 无法 require 云代码，只能复制；改一处要同步改另一处，
// picker-aitext-paper 风格的源码一致性测试会守)。预览按拆出的子题逐个显示，和 PDF 输出对齐。
function scanQuestionMarkers(text) {
  const s = String(text || '');
  const marks = [];
  const reBracket = /【\s*(\d{1,4})\s*】/g;
  let m;
  while ((m = reBracket.exec(s)) !== null) {
    marks.push({ idx: m.index, end: m.index + m[0].length, no: parseInt(m[1], 10), kind: 'bracket' });
  }
  const reNum = /(?:^|\n)\s*(\d{1,3})\s*[.．、](?!\d)/g;
  while ((m = reNum.exec(s)) !== null) {
    const numStart = m.index + m[0].indexOf(m[1]);
    marks.push({ idx: numStart, end: numStart + (m[0].length - (numStart - m.index)), no: parseInt(m[1], 10), kind: 'num' });
  }
  marks.sort((a, b) => a.idx - b.idx);
  return marks;
}
function sliceByMarkers(text, marks) {
  const s = String(text || '');
  if (!marks || marks.length < 2) return [{ no: '', text: s.trim() }];
  const out = [];
  for (let i = 0; i < marks.length; i++) {
    const cur = marks[i];
    const next = marks[i + 1];
    const seg = s.slice(cur.end, next ? next.idx : s.length).trim();
    out.push({ no: String(cur.no), text: seg });
  }
  return out;
}
// 答案行内数字链拆段（与 generatePaper.splitInlineNumbered 字节一致）
function splitInlineNumbered(text) {
  const s = String(text || '').trim();
  if (!s) return [];
  const re = /(?:^|[\n\r。！？!?；;：:，,）)]\s*|\s)(\d{1,3})\s*[.．、](?!\d)/g;
  const hits = [];
  let m;
  while ((m = re.exec(s)) !== null) {
    hits.push({ idx: m.index + m[0].indexOf(m[1]), end: m.index + m[0].length, no: parseInt(m[1], 10) });
  }
  const chain = [];
  for (const h of hits) {
    if (chain.length === 0) { if (h.no === 1) chain.push(h); }
    else if (h.no === chain[chain.length - 1].no + 1) chain.push(h);
  }
  if (chain.length < 2) return [s];
  const out = [];
  for (let i = 0; i < chain.length; i++) {
    const cur = chain[i];
    const next = chain[i + 1];
    out.push(s.slice(cur.end, next ? next.idx : s.length).trim());
  }
  return out;
}
// 一条记录拆成子题 [{ qText, answer }]（长度 ≥1）。闸门同云端：aiQuestionCount===1 强制单题；
// >1 才拆；缺失时要求 ≥2 个【N】方括号。答案按行内数字链切、按序 zip。
function splitRecordIntoQuestions(w) {
  const single = () => [{ qText: stripStudentWork((w && w.ocrText) || '') || (w && w.title) || '', answer: (w && (w.aiAnswer || w.answer)) || '' }];
  if (!w) return single();
  const rawOcr = w.ocrText && String(w.ocrText).trim() ? stripStudentWork(w.ocrText) : '';
  const count = Math.max(0, parseInt(w.aiQuestionCount, 10) || 0);
  if (count === 1) return single();
  if (!rawOcr) return single();
  const ocrMarks = scanQuestionMarkers(rawOcr);
  const bracketCount = ocrMarks.filter(mk => mk.kind === 'bracket').length;
  const shouldSplit = count > 1 ? ocrMarks.length >= 2 : bracketCount >= 2;
  if (!shouldSplit) return single();
  const qSegs = sliceByMarkers(rawOcr, ocrMarks);
  if (qSegs.length < 2) return single();
  const ansStr = String((w.aiAnswer || w.answer) || '');
  const ansSegs = splitInlineNumbered(ansStr);
  const ansMulti = ansSegs.length >= qSegs.length;
  return qSegs.map((seg, i) => ({
    qText: seg.text,
    answer: ansMulti ? (ansSegs[i] != null ? ansSegs[i] : '') : (i === 0 ? ansStr : '')
  }));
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

// 图形包围盒是否可用（与 generatePaper.isUsableRect / aiAnalyzeWrong.cleanRectInput 同口径）。
function hasUsableFigureRect(w) {
  const r = w && w.figureRect;
  if (!r || typeof r !== 'object') return false;
  const { nx, ny, nw, nh } = r;
  const ok = [nx, ny, nw, nh].every(n => Number.isFinite(n) && n >= 0 && n <= 1);
  return ok && nw > 0 && nh > 0;
}

// 这道题在组卷里是否带图：AI 给了可用图形框、或已有夸克切好的几何图。
function hasFigure(w) {
  return hasUsableFigureRect(w) || !!(w && w.figureFileID);
}

// 这道题「应该有图但还没定位到图形」：题干/题型显示它依赖图（如图/坐标系/几何…），
// 但还没有可用的 figureRect（也没夸克切图），且有图可让 AI 定位 → 组卷补跑一次 AI 把图形框出来。
// 这是 337-341 这类【已有题干文字、但图形没抠出来】的题贴不出图的根因入口。
function needsFigure(w) {
  if (!w) return false;
  if (hasFigure(w)) return false;                    // 已有图形框/夸克切图 → 不用补
  if (!previewImageFileID(w)) return false;          // 没有任何图可让 AI 定位 → 补不了
  const txt = w.ocrText ? String(w.ocrText).trim() : '';
  // 题干明说「如图/坐标系/几何…」或题型是强依赖图形类 → 判定为「应该有图」
  return FIGURE_REF_RE.test(txt) || GRAPHIC_DEPENDENT_TYPES.has(w.questionType);
}

Page({
  data: {
    paperId: '',
    count: 0,
    copies: 1,
    paper: null,         // 已加载的 paper 记录
    wrongs: [],          // 题目列表
    previewQs: [],       // 实际渲染的前 3 道做预览
    answerUnits: [],     // 卷末「参考答案」预览：按子题拆开逐条
    loading: true,

    // 可调整的设置（初值来自上游 settings, 用户在本页可改）
    size: 'A4',
    cols: 1,
    answerPos: '题后',
    showAnswer: true,
    withScoreLine: true,
    withImage: true,   // 默认贴图：去手迹后的干净几何图随题印出（纯文字题由 isTextOnlyQuestion 自动跳过）
    figureErase: true, // 图形去手写：开=AI 补图形前先去手写、裁干净几何图；关=直接用原图裁（带手写，省额度）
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

    // 预览：先把每条记录展开成「子题单元」(一张多题照片 → 多道题)，再取前 3 道，
    // 与导出的 PDF 逐题对齐（各自编号、间距、作答区）。
    // 单题记录 → 1 个 unit（原样）；多题记录 → 多个 unit，子题只显文字
    //（预览无法裁图，且 PDF 对多题记录也不贴整张多题照片 → 预览一律文字，口径一致）。
    const allUnits = [];
    wrongs.forEach((w) => {
      const subs = splitRecordIntoQuestions(w);
      if (subs.length <= 1) {
        allUnits.push({
          ...w,
          _uk: String(w._id || w.id || allUnits.length),
          qText: stripStudentWork(w.ocrText) || w.title || '',
          textOnly: !hasFigure(w) && isTextOnlyQuestion(w),
          _imgFileID: previewImageFileID(w)
        });
      } else {
        subs.forEach((sub, i) => {
          allUnits.push({
            ...w,
            _uk: String(w._id || w.id || allUnits.length) + '#' + i,
            qText: sub.qText,
            aiAnswer: sub.answer,
            answer: '',
            textOnly: true,   // 多题子题：预览只显文字，不贴整张多题照片
            _imgFileID: ''
          });
        });
      }
    });
    const unitCount = allUnits.length;
    const previewSrc = allUnits.slice(0, 3);
    const fileIDs = [...new Set(previewSrc.map(p => p._imgFileID).filter(Boolean))];
    const urlMap = {};
    if (fileIDs.length) {
      try {
        const tr = await new Promise((res, rej) => wx.cloud.getTempFileURL({ fileList: fileIDs, success: res, fail: rej }));
        (tr.fileList || []).forEach(it => { if (it && it.fileID && it.tempFileURL) urlMap[it.fileID] = it.tempFileURL; });
      } catch (_) { /* 签名失败：预览自动回退文字 */ }
    }
    const previewQs = previewSrc.map(p => ({ ...p, imgUrl: urlMap[p._imgFileID] || '' }));

    // 卷末「参考答案」预览也按子题逐条列（与 PDF 卷末答案编号一致）
    const answerUnits = allUnits.map((u, i) => ({
      _uk: u._uk || String(i),
      no: i + 1,
      ans: (u.aiAnswer || u.answer || '')
    }));

    // 需要 AI 补的题数（驱动「AI 识别」按钮）：① 还没题干、有图可识别的题；
    // ② 已有题干但「应该有图却没定位到图形」的题（如 337-341）。两类合并去重计数。
    const aiPending = wrongs.filter(w =>
      (!hasOcr(w) && previewImageFileID(w)) || needsFigure(w)
    ).length;

    // 3. 合并设置（来自 paper.settings, 没设置则用默认）
    const s = (paper && paper.settings) || {};
    const answerPos = s.answerPos || (s.withAnswer === false ? '不显示' : '题后');
    this.setData({
      paper,
      wrongs,
      previewQs,
      answerUnits,
      // 预览题数用「拆题后的逻辑题数」，与 PDF 卷头「共 N 题」一致（多题照片拆开后 > 记录数）
      count: unitCount || (paper ? paper.count : this.data.count),
      copies: paper && paper.settings && paper.settings.copies ? paper.settings.copies : this.data.copies,
      size: s.size || 'A4',
      cols: s.cols || 1,
      answerPos,
      showAnswer: answerPos !== '不显示',
      withScoreLine: s.withScoreLine !== false,
      // 默认贴图（去手迹后的干净几何图随题印出）；仅当用户显式关过(存为 false)才不贴。
      withImage: s.withImage !== false,
      // 图形去手写：默认开（更美观）；仅用户显式关过(存 false)才关。
      figureErase: s.figureErase !== false,
      withExplain: s.withExplain === true,
      groupByType: s.groupByType !== false,
      aiPending,
      loading: false
    }, () => { this._persistedSig = this._settingsSig(); });
  },

  back() { wx.navigateBack(); },

  // 批量 AI 识别：两类目标都补——
  //   ① 还没题干(ocrText)的题：提取印刷题干 + 题型 + 答案/解析；
  //   ② 已有题干、但「应该有图却没定位到图形」的题（如 337-341）：补跑 AI 把图形框(figureRect)抠出来。
  // 有去手写图(erasedFileID)就喂它（干净、AI 框图更准，组卷裁它坐标自洽），否则喂原图。
  // 之后组卷 PDF 会以清晰文字为主、有图形的题贴出裁好的几何图（generatePaper 已是此口径）。
  async aiRecognize() {
    if (this.data.aiRecognizing) return;
    if (!Access.ensureAccess()) return;
    const targets = (this.data.wrongs || []).filter(w =>
      (!hasOcr(w) && previewImageFileID(w)) || needsFigure(w)
    );
    if (!targets.length) { wx.showToast({ title: '题干与图形都已就绪', icon: 'none' }); return; }

    const ok = await new Promise(res => wx.showModal({
      title: 'AI 识别题干与图形',
      content: `将对 ${targets.length} 道题用 AI 提取印刷题干、并把几何图形抠出来（每题消耗 1 次 AI 额度）。识别后组卷用清晰文字，有图形的题贴出裁好的图。`,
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
          const hasOcrBefore = hasOcr(w);
          // 图更美观（受「图形去手写」开关控制）：开关开、这道题「需要图形」但还没去手写图 →
          // 先去一次手写拿干净图，让 AI 在干净图上框图形、组卷也裁干净图（figureSource='erased'）。
          // 开关关 → 跳过，用原图定位裁剪（带手写，省额度）。去手写失败一律 fail-open 退原图，绝不阻断。
          if (this.data.figureErase && !w.erasedFileID && needsFigure(w) && w.imageFileID) {
            try {
              const er = await C.call('eraseHandwriting', { fileID: w.imageFileID, wrongId: w._id });
              if (er && er.ok && er.erasedFileID) w.erasedFileID = er.erasedFileID;
            } catch (_) { /* 去手写失败：静默降级用原图 */ }
          }
          // 有去手写图就喂它（AI 在干净图上框图形更准，组卷裁同一张坐标自洽），否则喂原图/夸克图。
          const useErased = !!(w.erasedFileID);
          const fileID = useErased ? w.erasedFileID : previewImageFileID(w);
          const figureSource = useErased ? 'erased' : 'original';
          const r = await C.call('aiAnalyzeWrong', { fileID, userGrade: w.grade || '' });
          if (r && r.ok) {
            const patch = {};
            const ocr = (r.ocrText && String(r.ocrText).trim()) || '';
            // 只有原本没题干才写 ocrText：已有题干的题（如 337-341）本次只为补图形，
            // 不用新识别结果覆盖已有题干（多题记录重识别可能拼得不一样，避免打乱）。
            if (ocr && !hasOcr(w)) patch.ocrText = ocr;
            if (r.questionType && !w.questionType) patch.questionType = r.questionType;
            if (r.answer && !w.aiAnswer) patch.aiAnswer = r.answer;
            if (r.explain && !w.aiExplain) { patch.aiExplain = r.explain; patch.aiHint = r.explain; }
            if (Array.isArray(r.steps) && r.steps.length && !(w.aiSteps && w.aiSteps.length)) patch.aiSteps = r.steps;
            if (r.questionCount && !w.aiQuestionCount) patch.aiQuestionCount = r.questionCount;
            // AI 识别出的图形包围盒 + 相对哪张图（erased/original）：组卷据此裁对应图贴图。
            // 无图为 null，不写避免抹掉历史。
            if (r.figureRect) { patch.figureRect = r.figureRect; patch.figureSource = figureSource; }
            if (Array.isArray(r.knowledge) && r.knowledge.length && !(w.knowledge && w.knowledge.length)) {
              patch.knowledge = r.knowledge; patch.knowledgePoints = r.knowledge.slice(0, 5);
            }
            if (Object.keys(patch).length) {
              try { await C.call('updateWrong', { id: w._id, patch }); } catch (_) {}
            }
            // 成败判定：补出了题干、或补出了图形，都算这道成功
            const gotSomething = (ocr && !hasOcrBefore) || r.figureRect;
            if (!gotSomething) failed++;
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
      figureErase: this.data.figureErase,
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
  toggleFigureErase() { this.setData({ figureErase: !this.data.figureErase }); },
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
      figureErase: this.data.figureErase,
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

    // 下载到本地 + wx.openDocument 直接打开。
    // 网络类失败（TLS 握手断开 / socket disconnected）多为瞬时抖动，自动重试一次再报错。
    try {
      const downloadOnce = () => new Promise((resolve, reject) => {
        wx.cloud.downloadFile({ fileID: r.fileID, success: resolve, fail: reject });
      });
      let dl;
      try {
        dl = await downloadOnce();
      } catch (e1) {
        const m1 = (e1 && (e1.errMsg || e1.message)) || '';
        // 网络/TLS 类瞬时错误 → 退避 800ms 重试一次；非网络类（真权限问题）不重试直接抛
        if (/socket|TLS|network|timeout|disconnect|ECONN|fail/i.test(m1)) {
          await new Promise(res => setTimeout(res, 800));
          dl = await downloadOnce();
        } else {
          throw e1;
        }
      }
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
      const em = (e && (e.errMsg || e.message)) || '';
      // 区分「网络抖动」与「真权限问题」，别一律甩「去设权限」误导用户白跑一趟。
      const isNetwork = /socket|TLS|network|timeout|disconnect|ECONN/i.test(em);
      wx.showModal({
        title: '下载失败',
        content: isNetwork
          ? ('网络不稳定，PDF 下载中断了。请检查网络后重新点「下载 PDF」。\n' + em)
          : ('云存储下载失败, 可能权限未放行。\n请到云开发控制台 → 云存储 → 权限, 把 papers/ 设为"仅创建者可读写"。\n' + em),
        confirmText: isNetwork ? '重试' : '知道了',
        showCancel: isNetwork,
        success: (res) => {
          // 网络失败 → 点「重试」再下载一次这份已生成好的 PDF（fileID 还在）
          if (isNetwork && res.confirm) this.exportAndAct(mode);
        }
      });
    }
  }
});
