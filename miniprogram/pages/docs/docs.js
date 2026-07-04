const C = require('../../utils/cloud.js');
const G = require('../../utils/grade-state.js');

Page({
  data: {
    stats: { wrong: 0, paper: 0, accuracy: 0 },
    grade: '不限年级',
    gpVisible: false,
    loading: false
  },
  async onShow() {
    this.setData({ loading: true });
    try {
      await C.ready();
    } catch (_) {
      this.setData({ loading: false });
      return;
    }
    this.setData({ grade: G.getGrade() });
    await this.refreshStats();
    this.setData({ loading: false });
  },

  async refreshStats() {
    const where = G.whereClause(this.data.grade);
    try {
      // 试卷数 + 正确率走云函数(不依赖年级)
      let paper = 0, accuracy = 0;
      try {
        const r = await C.call('listMine', { grade: this.data.grade });
        if (r && r.stats) {
          paper = r.stats.paper || 0;
          accuracy = r.stats.accuracy || 0;
        }
      } catch (_) {}

      // 错题数:按当前年级 count
      const q = where
        ? C.db().collection('wrongs').where(where)
        : C.db().collection('wrongs');
      const wRes = await q.count();

      this.setData({
        'stats.wrong': wRes.total || 0,
        'stats.paper': paper,
        'stats.accuracy': accuracy
      });
    } catch (e) {
      // 云开发不可用 → 走本地 wrongList
      const list = wx.getStorageSync('wrongList') || [];
      const paperList = wx.getStorageSync('paperList') || [];
      this.setData({
        'stats.wrong': G.filterList(list, this.data.grade).length,
        'stats.paper': paperList.length
      });
    }
  },

  goAnalysis() { wx.navigateTo({ url: '/packageTool/analysis/analysis' }); },
  // 全部AI解题：跳错题页并预筛「已 AI 解题」的题（AI 讲题 / 拍照解题）
  goAiSolved() { wx.navigateTo({ url: '/pages/wrong/wrong?filter=hasai' }); },
  goPapers() { wx.navigateTo({ url: '/packageTool/papers/papers' }); },
  goMyWrong() { wx.navigateTo({ url: '/packageTool/mywrong/mywrong' }); },
  goAllWrong() { wx.navigateTo({ url: '/pages/wrong/wrong' }); },
  goShoot() { wx.navigateTo({ url: '/pages/shoot/shoot?mode=wrong' }); },
  pickGrade() { this.setData({ gpVisible: true }); },
  onGradePick(e) {
    const v = e.detail.value;
    this.setData({ grade: v, gpVisible: false });
    G.setGrade(v);  // 写入全局,其他页 onShow 时即用
    this.refreshStats();
  },
  onGradeClose() { this.setData({ gpVisible: false }); }
});
