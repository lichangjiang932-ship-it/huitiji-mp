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
    groupByType: true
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
      loading: false
    }, () => { this._persistedSig = this._settingsSig(); });
  },

  back() { wx.navigateBack(); },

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
