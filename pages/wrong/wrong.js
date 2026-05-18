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
    try {
      const r = await C.db().collection('wrongs').where({ subject: sub }).orderBy('createdAt','desc').limit(50).get();
      this.setData({ list: r.data, loading: false });
    } catch (e) {
      const local = (wx.getStorageSync('wrongList') || []).filter(x => x.subject === sub);
      this.setData({ list: local, loading: false });
    }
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
    this.setData({ [this.data.popKey]: v, popKey: '' });
  },
  optionsFor(k) {
    return {
      grade: ['一年级上','一年级下','二年级上','二年级下','三年级上','三年级下'],
      source: ['错题来源','作业','考试','练习册'],
      time: ['收集时间','今日','本周','本月'],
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
