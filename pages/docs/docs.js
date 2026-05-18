const C = require('../../utils/cloud.js');

Page({
  data: {
    dateRange: '2026.05.12-2026.05.18',
    trialLeft: 2,
    stats: { wrong: 0, paper: 0, accuracy: 0 },
    grade: '一年级下'
  },
  async onShow() {
    await C.ready();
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
  pickGrade() {
    const opts = ['一年级上','一年级下','二年级上','二年级下','三年级上','三年级下'];
    wx.showActionSheet({ itemList: opts, success: (r) => this.setData({ grade: opts[r.tapIndex] }) });
  }
});
