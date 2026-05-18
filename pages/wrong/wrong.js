const app = getApp();
const C = require('../../utils/cloud.js');

Page({
  data: {
    subjects: [],
    activeSubject: '语文',
    grade: '一年级上',
    source: '错题来源',
    time: '收集时间',
    practice: '练习次数',
    list: [],
    loading: true,
    selectMode: false,
    selected: {},
    popKey: '',
    popOptions: []
  },
  async onShow() {
    this.setData({
      subjects: app.globalData.subjects,
      loading: true
    });
    await this.refresh();
  },
  async refresh() {
    await C.ready();
    const sub = this.data.activeSubject;
    let list = [];
    try {
      const r = await C.db().collection('wrongs').where({ subject: sub }).orderBy('createdAt','desc').limit(200).get();
      list = r.data;
    } catch (e) {
      list = (wx.getStorageSync('wrongList') || []).filter(x => x.subject === sub);
    }
    this.setData({ rawList: list }, () => this.applyFilter());
  },

  applyFilter() {
    let list = [...(this.data.rawList || [])];
    const { grade, source, time, practice } = this.data;

    // 年级
    if (grade && grade !== '年级') {
      list = list.filter(x => !x.grade || x.grade.startsWith(grade));
    }
    // 来源
    if (source && source !== '错题来源' && source !== '全部') {
      list = list.filter(x => x.source === source);
    }
    // 时间
    if (time && time !== '收集时间' && time !== '全部') {
      const now = Date.now();
      const day = 24 * 3600 * 1000;
      const span = { '今日': day, '本周': 7*day, '本月': 30*day }[time];
      if (span) {
        list = list.filter(x => {
          const t = x.createdAt ? new Date(x.createdAt).getTime() : 0;
          return now - t < span;
        });
      }
    }
    // 练习次数
    if (practice && practice !== '练习次数' && practice !== '全部') {
      list = list.filter(x => {
        const p = x.practiced || 0;
        if (practice === '练习0次') return p === 0;
        if (practice === '练习1次') return p === 1;
        if (practice === '练习2次') return p === 2;
        if (practice === '练习2次+') return p >= 2;
        return true;
      });
    }
    this.setData({ list, loading: false });
  },
  pickSubject(e) {
    this.setData({ activeSubject: e.currentTarget.dataset.s, loading: true });
    this.refresh();
  },
  openPop(e) {
    const k = e.currentTarget.dataset.k;
    this.setData({ popKey: k, popOptions: this.optionsFor(k) });
  },
  closePop() { this.setData({ popKey: '' }); },
  pickPopOption(e) {
    const v = e.currentTarget.dataset.v;
    this.setData({ [this.data.popKey]: v, popKey: '' }, () => this.applyFilter());
  },
  optionsFor(k) {
    return {
      grade:    ['全部','一年级','二年级','三年级','四年级','五年级','六年级','初一','初二','初三','高一','高二','高三'],
      source:   ['全部','作业','考试','练习册','拍照','框选'],
      time:     ['全部','今日','本周','本月'],
      practice: ['全部','练习0次','练习1次','练习2次','练习2次+']
    }[k] || [];
  },
  goShoot() { wx.navigateTo({ url: '/pages/shoot/shoot?mode=wrong' }); },
  goCompose() {
    if (!this.data.list.length) { wx.showToast({ title: '还没有错题哦', icon: 'none' }); return; }
    this.setData({ selectMode: !this.data.selectMode });
  },
  toggleItem(e) {
    if (!this.data.selectMode) return;
    const id = e.currentTarget.dataset.id;
    const sel = { ...this.data.selected };
    sel[id] = !sel[id];
    this.setData({ selected: sel });
  }
});
