const C = require('../../utils/cloud.js');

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
    withImage: false,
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
      } catch (e) {
        const local = wx.getStorageSync('paperList') || [];
        paper = local.find(p => p._id === this.data.paperId) || null;
      }
    }

    // 2. 拉错题正文（按 wrongIds，分批 100，拉完后按 wrongIds 原顺序排序）
    if (paper && paper.wrongIds && paper.wrongIds.length) {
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

    // 3. 合并设置（来自 paper.settings, 没设置则用默认）
    const s = (paper && paper.settings) || {};
    const answerPos = s.answerPos || (s.withAnswer === false ? '不显示' : '题后');
    this.setData({
      paper,
      wrongs,
      previewQs: wrongs.slice(0, 3),
      count: paper ? paper.count : this.data.count,
      copies: paper && paper.settings && paper.settings.copies ? paper.settings.copies : this.data.copies,
      size: s.size || 'A4',
      cols: s.cols || 1,
      answerPos,
      showAnswer: answerPos !== '不显示',
      withScoreLine: s.withScoreLine !== false,
      withImage: s.withImage === true,
      withExplain: s.withExplain === true,
      groupByType: s.groupByType !== false,
      loading: false
    });
  },

  back() { wx.navigateBack(); },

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
    } catch (e) {
      const list = wx.getStorageSync('paperList') || [];
      const i = list.findIndex(p => p._id === this.data.paperId);
      if (i >= 0) { list[i].settings = settings; wx.setStorageSync('paperList', list); }
    }
  },

  async preview()  { await this.persistSettings(); await this.exportAndAct('preview'); },
  async download() {
    await this.persistSettings();
    if (!this.data.wrongs.length) { wx.showToast({ title: '试卷为空', icon: 'none' }); return; }
    await this.exportAndAct('download');
  },
  async share()    { await this.persistSettings(); await this.exportAndAct('share'); },

  async exportAndAct(mode) {
    if (!this.data.paperId) { wx.showToast({ title: '试卷不存在', icon: 'none' }); return; }
    wx.showLoading({ title: '生成中...', mask: true });
    let url = '';
    try {
      const r = await C.call('generatePaper', { paperId: this.data.paperId });
      // H7 注：tempURL 有效期 2 小时。如果以后加「历史导出列表」，
      // 必须在展示前用 wx.cloud.getTempFileURL(paper.exportFileID) 重签。
      url = r && r.tempURL;
    } catch (e) {
      wx.hideLoading();
      wx.showModal({
        title: '生成失败',
        content: '请确认云函数 generatePaper 已部署。\n' + (e && e.message ? e.message : ''),
        showCancel: false
      });
      return;
    }
    wx.hideLoading();
    if (!url) { wx.showToast({ title: '未获取到下载链接', icon: 'none' }); return; }
    wx.setClipboardData({
      data: url,
      success: () => {
        const tip = mode === 'download'
          ? '下载链接已复制\n电脑浏览器打开后 Ctrl/⌘ + P 保存为 PDF'
          : mode === 'share'
            ? '试卷链接已复制\n可发送给学生 / 家长 / 微信群'
            : '预览链接已复制\n电脑浏览器打开查看完整试卷';
        wx.showModal({ title: '完成', content: tip, showCancel: false, confirmText: '知道了' });
      }
    });
  }
});
