const C = require('../../utils/cloud.js');
Page({
  data: {
    grade: '一年级上',
    subject: '全部科目',
    list: [],
    selected: {},
    count: 0,
    loading: true
  },
  async onShow() {
    this.setData({ loading: true });
    await C.ready();
    try {
      const r = await C.db().collection('wrongs').orderBy('createdAt','desc').limit(50).get();
      this.setData({ list: r.data, loading: false });
    } catch (e) {
      this.setData({ list: wx.getStorageSync('wrongList') || [], loading: false });
    }
  },
  back() { wx.navigateBack(); },
  toggle(e) {
    const id = e.currentTarget.dataset.id;
    const sel = { ...this.data.selected };
    sel[id] = !sel[id];
    const count = Object.values(sel).filter(Boolean).length;
    this.setData({ selected: sel, count });
  },
  selectAll() {
    const sel = {};
    this.data.list.forEach(x => sel[x._id || x.id] = true);
    this.setData({ selected: sel, count: this.data.list.length });
  },
  clearAll() { this.setData({ selected: {}, count: 0 }); },
  pickGrade() {
    const opts = ['一年级上','一年级下','二年级上','二年级下','三年级上','三年级下'];
    wx.showActionSheet({ itemList: opts, success: r => this.setData({ grade: opts[r.tapIndex] }) });
  },
  pickSubject() {
    const opts = ['全部科目','语文','数学','英语','物理','化学','生物'];
    wx.showActionSheet({ itemList: opts, success: r => this.setData({ subject: opts[r.tapIndex] }) });
  },
  async next() {
    if (!this.data.count) { wx.showToast({ title: '请先选择错题', icon: 'none' }); return; }
    const ids = Object.entries(this.data.selected).filter(([,v]) => v).map(([k]) => k);
    wx.showLoading({ title: '生成中...' });
    let paperId = '';
    try {
      const r = await C.call('composeAndSave', { wrongIds: ids, settings: { cols: 2, size: 'A4', withAnswer: false } });
      paperId = r && r.paperId;
    } catch (e) {
      const list = wx.getStorageSync('paperList') || [];
      paperId = 'p' + Date.now();
      list.unshift({ _id: paperId, wrongIds: ids, count: ids.length, createdAt: new Date().toISOString() });
      wx.setStorageSync('paperList', list);
    }
    wx.hideLoading();
    wx.navigateTo({ url: '/pages/print/print?count=' + this.data.count + '&paperId=' + paperId });
  }
});
