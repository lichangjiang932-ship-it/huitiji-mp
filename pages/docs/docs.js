const C = require('../../utils/cloud.js');

Page({
  data: {
    stats: { wrong: 0, paper: 0, accuracy: 0 },
    grade: '一年级 下学期',
    gradeSheetVisible: false,
    gradeStage: '小学',
    stages: ['小学','中学','高中','大学','其他'],
    gradeMap: {
      '小学': ['一年级 上学期','一年级 下学期','二年级 上学期','二年级 下学期','三年级 上学期','三年级 下学期','四年级 上学期','四年级 下学期','五年级 上学期','五年级 下学期','六年级 上学期','六年级 下学期'],
      '中学': ['七年级 上学期','七年级 下学期','八年级 上学期','八年级 下学期','九年级 上学期','九年级 下学期'],
      '高中': ['高一 上学期','高一 下学期','高二 上学期','高二 下学期','高三 上学期','高三 下学期'],
      '大学': ['大一 上学期','大一 下学期','大二 上学期','大二 下学期','大三 上学期','大三 下学期','大四 上学期','大四 下学期'],
      '其他': ['考研','考公务员','考教师证','司法考试','注册会计师','其他年级']
    },
    gradeList: []
  },
  onLoad() {
    this.setData({ gradeList: this.data.gradeMap[this.data.gradeStage] });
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
    // 根据当前 grade 猜一下学段
    let stage = this.data.gradeStage || '小学';
    Object.entries(this.data.gradeMap).forEach(([k, arr]) => {
      if (arr.indexOf(this.data.grade) >= 0) stage = k;
    });
    this.setData({
      gradeSheetVisible: true,
      gradeStage: stage,
      gradeList: this.data.gradeMap[stage]
    });
  },
  closeGradeSheet() { this.setData({ gradeSheetVisible: false }); },
  noop() {},
  switchStage(e) {
    const stage = e.currentTarget.dataset.stage;
    this.setData({ gradeStage: stage, gradeList: this.data.gradeMap[stage] });
  },
  pickGradeItem(e) {
    const g = e.currentTarget.dataset.g;
    this.setData({ grade: g, gradeSheetVisible: false });
    // 持久化选择
    wx.setStorageSync('docs_grade', g);
  }
});
