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
    cols: 2,
    answerPos: '题后',
    showAnswer: true,
    withScoreLine: true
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

    // 2. 拉错题正文（按 wrongIds）
    if (paper && paper.wrongIds && paper.wrongIds.length) {
      try {
        const _ = C.db().command;
        const r = await C.db().collection('wrongs').where({ _id: _.in(paper.wrongIds) }).get();
        wrongs = r.data || [];
      } catch (e) {
        const local = wx.getStorageSync('wrongList') || [];
        const set = new Set(paper.wrongIds);
        wrongs = local.filter(w => set.has(w._id || w.id));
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
      cols: s.cols || 2,
      answerPos,
      showAnswer: answerPos !== '不显示',
      withScoreLine: s.withScoreLine !== false,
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

  async preview() {
    await this.persistSettings();
    wx.showToast({ title: 'PDF 预览待接入', icon: 'none' });
  },
  async download() {
    await this.persistSettings();
    if (!this.data.wrongs.length) {
      wx.showToast({ title: '试卷为空', icon: 'none' });
      return;
    }
    wx.showModal({
      title: '准备下载',
      content: `共 ${this.data.count} 道题，将打印 ${this.data.copies} 份（${this.data.size} ${this.data.cols} 列）\nPDF 生成需后端云函数支持，当前为占位提示。`,
      showCancel: false
    });
  },
  async share() {
    await this.persistSettings();
    wx.showShareMenu();
    wx.showToast({ title: '右上角分享', icon: 'none' });
  }
});
