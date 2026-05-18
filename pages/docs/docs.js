const C = require('../../utils/cloud.js');

Page({
  data: {
    stats: { wrong: 0, paper: 0, accuracy: 0 },
    grade: '一年级 下学期',
    gpVisible: false,
    rangeLabel: ''
  },
  async onShow() {
    await C.ready();
    // 计算本周范围 (同 analysis 页)
    const today = new Date();
    const day = today.getDay() || 7;
    const monday = new Date(today); monday.setDate(today.getDate() + 1 - day);
    const sunday = new Date(monday); sunday.setDate(monday.getDate() + 6);
    const fmt = (d) => `${d.getFullYear()}.${String(d.getMonth()+1).padStart(2,'0')}.${String(d.getDate()).padStart(2,'0')}`;
    this.setData({ rangeLabel: `${fmt(monday)}-${fmt(sunday)}` });
    const cached = wx.getStorageSync('docs_grade');
    if (cached) this.setData({ grade: cached });
    try {
      const r = await C.call('listMine');
      if (r.result && r.result.stats) this.setData({ stats: r.result.stats });
    } catch (e) {
      const list = wx.getStorageSync('wrongList') || [];
      this.setData({ 'stats.wrong': list.length });
    }
  },
  goAnalysis() { wx.navigateTo({ url: '/pages/analysis/analysis' }); },
  goPapers() { wx.navigateTo({ url: '/pages/papers/papers' }); },
  goMyWrong() { wx.navigateTo({ url: '/pages/mywrong/mywrong' }); },
  goShoot() { wx.navigateTo({ url: '/pages/shoot/shoot?mode=wrong' }); },
  pickGrade() { this.setData({ gpVisible: true }); },
  onGradePick(e) {
    const v = e.detail.value;
    this.setData({ grade: v, gpVisible: false });
    wx.setStorageSync('docs_grade', v);
  },
  onGradeClose() { this.setData({ gpVisible: false }); }
});
