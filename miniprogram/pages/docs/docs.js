const C = require('../../utils/cloud.js');
const G = require('../../utils/grade-state.js');
const R = require('../../utils/routes.js');
const Log = require('../../utils/log.js');

Page({
  data: {
    stats: { wrong: 0, paper: 0, accuracy: 0 },
    grade: '不限年级',
    gpVisible: false,
    loading: false
  },
  async onShow() {
    // 首次进页才显骨架全量加载；之后再进本页(从子页返回/切 tab)只静默后台刷新，
    // 不再闪骨架、不打断——统计数轻量(count + listMine)，静默更新即可，避免"每次进都重载"的观感。
    const grade = G.getGrade();
    const firstLoad = !this._loaded;
    this.setData({ grade });
    if (firstLoad) this.setData({ loading: true });
    try {
      await C.ready();
    } catch (_) {
      if (firstLoad) this.setData({ loading: false });
      return;
    }
    await this.refreshStats();
    this._loaded = true;
    if (firstLoad) this.setData({ loading: false });
  },

  // 下拉刷新：手动拉一次最新统计
  async onPullDownRefresh() {
    try {
      await C.ready();
      this.setData({ grade: G.getGrade() });
      await this.refreshStats();
    } catch (_) { /* 静默，下面照常收起下拉 */ }
    wx.stopPullDownRefresh();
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
      } catch (e) { Log.warn('[docs] refreshStats 失败', e); }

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

  goAnalysis() { wx.navigateTo({ url: R.analysis() }); },
  // 全部AI解题：跳错题页并预筛「已 AI 解题」的题（AI 讲题 / 拍照解题）
  goAiSolved() { wx.navigateTo({ url: R.wrong({ filter: 'hasai' }) }); },
  goPapers() { wx.navigateTo({ url: R.papers() }); },
  goMyWrong() { wx.navigateTo({ url: R.mywrong() }); },
  goAllWrong() { wx.navigateTo({ url: R.wrongAll() }); },
  goShoot() { wx.navigateTo({ url: R.shootWrong() }); },
  pickGrade() { this.setData({ gpVisible: true }); },
  onGradePick(e) {
    const v = e.detail.value;
    this.setData({ grade: v, gpVisible: false });
    G.setGrade(v);  // 写入全局,其他页 onShow 时即用
    this.refreshStats();
  },
  onGradeClose() { this.setData({ gpVisible: false }); }
});
