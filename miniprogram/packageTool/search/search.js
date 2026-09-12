const C = require('../../utils/cloud.js');
const G = require('../../utils/grade-state.js');
const Access = require('../../utils/access.js');
const R = require('../../utils/routes.js');

Page({
  data: {
    keyword: '',
    history: [],
    hot: ['错题', '数学', '语文', '组卷', '试卷'],
    results: [],
    searching: false,
    loaded: false
  },
  onLoad() {
    this.setData({ history: wx.getStorageSync('searchHistory') || [] });
  },
  back() { wx.navigateBack(); },
  onInput(e) { this.setData({ keyword: e.detail.value }); },
  clear() { this.setData({ keyword: '', results: [], loaded: false }); },
  clearHistory() {
    wx.setStorageSync('searchHistory', []);
    this.setData({ history: [] });
  },
  pickHistory(e) {
    this.setData({ keyword: e.currentTarget.dataset.k }, () => this.doSearch());
  },
  async doSearch() {
    // 全功能 VIP 门禁：搜索属功能操作（云端 searchWrongs 有硬闸）
    if (!Access.ensureAccess()) return;
    const k = (this.data.keyword || '').trim();
    if (!k) return;
    const h = [k, ...this.data.history.filter(x => x !== k)].slice(0, 10);
    this.setData({ history: h, searching: true, loaded: false });
    wx.setStorageSync('searchHistory', h);

    try { await C.ready(); } catch (e) { /* 隐私未同意等：ready() reject 不能变成未处理的 rejection 卡死 loading */ }
    let results = [];
    try {
      const r = await C.call('searchWrongs', { q: k, page: 1, size: 30, grade: G.getGrade() });
      results = (r && r.list) || [];
    } catch (e) {
      // 本地兑底
      const reg = new RegExp(k.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i');
      results = G.filterList(wx.getStorageSync('wrongList') || [], G.getGrade()).filter(x =>
        reg.test(x.title || '') || reg.test(x.subject || '') || reg.test(x.ocrText || '')
      ).map(x => ({
        _id: x._id || x.id, subject: x.subject, grade: x.grade,
        title: x.title, snippet: x.title || x.subject || '',
        imageFileID: x.imageFileID, practiced: x.practiced || 0
      }));
    }
    this.setData({ results, searching: false, loaded: true });
  },
  openItem(e) {
    const id = e.currentTarget.dataset.id;
    wx.navigateTo({ url: R.detail(id) });
  }
});
