const C = require('../../utils/cloud.js');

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
    const k = (this.data.keyword || '').trim();
    if (!k) return;
    // 加入历史
    const h = [k, ...this.data.history.filter(x => x !== k)].slice(0, 10);
    this.setData({ history: h, searching: true, loaded: false });
    wx.setStorageSync('searchHistory', h);

    await C.ready();
    let results = [];
    try {
      // 简单 title contains 匹配（云开发 db.RegExp）
      const _ = wx.cloud.database().command;
      const reg = wx.cloud.database().RegExp({ regexp: k, options: 'i' });
      const r = await C.db().collection('wrongs').where({ title: reg }).limit(50).get();
      results = r.data;
    } catch (e) {
      results = (wx.getStorageSync('wrongList') || []).filter(x =>
        (x.title || '').includes(k) || (x.subject || '').includes(k)
      );
    }
    this.setData({ results, searching: false, loaded: true });
  },
  openItem(e) {
    const id = e.currentTarget.dataset.id;
    wx.navigateTo({ url: '/pages/detail/detail?id=' + id });
  }
});
