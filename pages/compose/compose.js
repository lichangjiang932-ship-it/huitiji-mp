const app = getApp();
const C = require('../../utils/cloud.js');

Page({
  data: {
    // tabs & filters
    subjects: [],
    activeSubject: '全部',
    grade: '不限年级',
    source: '错题来源',
    time: '收集时间',

    // popover
    popKey: '',
    popOptions: [],

    // 年级弹层
    gpVisible: false,

    // 列表 & 勾选
    rawList: [],
    list: [],
    selected: {},
    count: 0,
    loading: true,

    // 试卷设置弹层
    setVisible: false,
    settings: {
      cols: 2,
      size: 'A4',
      answerPos: '题后',
      copies: 1,
      withScoreLine: true
    }
  },

  async onShow() {
    const subs = (app.globalData && app.globalData.subjects) || ['语文','数学','英语','物理','化学','生物'];
    this.setData({
      subjects: ['全部', ...subs],
      loading: true
    });
    await this.refresh();
  },

  async refresh() {
    await C.ready();
    let list = [];
    try {
      const r = await C.db().collection('wrongs').orderBy('createdAt', 'desc').limit(200).get();
      list = r.data || [];
    } catch (e) {
      list = wx.getStorageSync('wrongList') || [];
    }
    this.setData({ rawList: list, loading: false }, () => this.applyFilter());
  },

  applyFilter() {
    let list = [...(this.data.rawList || [])];
    const { activeSubject, grade, source, time } = this.data;

    if (activeSubject && activeSubject !== '全部') {
      list = list.filter(x => x.subject === activeSubject);
    }
    if (grade && grade !== '不限年级' && grade !== '全部' && grade !== '年级') {
      const key = String(grade).replace(/\s+/g, '').replace('上学期', '上').replace('下学期', '下');
      const stem = key.replace(/[上下]$/, '');
      list = list.filter(x => {
        if (!x.grade) return false;
        const g = String(x.grade).replace(/\s+/g, '');
        return g === key || g.startsWith(key) || g.startsWith(stem);
      });
    }
    if (source && source !== '错题来源' && source !== '全部') {
      list = list.filter(x => x.source === source);
    }
    if (time && time !== '收集时间' && time !== '全部') {
      const now = Date.now();
      const day = 86400 * 1000;
      const span = { '今日': day, '7天内': 7 * day, '本周': 7 * day, '本月': 30 * day }[time];
      if (span) {
        list = list.filter(x => {
          const t = x.createdAt ? new Date(x.createdAt).getTime() : 0;
          return now - t < span;
        });
      }
    }

    // 把当前 selected 里已不在筛选结果中的去掉
    const ids = new Set(list.map(x => x._id || x.id));
    const sel = {};
    let count = 0;
    Object.entries(this.data.selected).forEach(([k, v]) => {
      if (v && ids.has(k)) { sel[k] = true; count++; }
    });
    this.setData({ list, selected: sel, count });
  },

  pickSubject(e) {
    this.setData({ activeSubject: e.currentTarget.dataset.s }, () => this.applyFilter());
  },

  // 年级
  pickGrade() { this.setData({ gpVisible: true }); },
  onGradePick(e) { this.setData({ grade: e.detail.value, gpVisible: false }, () => this.applyFilter()); },
  onGradeClose() { this.setData({ gpVisible: false }); },

  // 来源 / 时间 popover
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
      source: ['全部', '默认错题本', '随堂测验', '单元测试', '期中考试', '期末考试', '课后练习', '校外辅导'],
      time:   ['全部', '今日', '7天内', '本周', '本月']
    }[k] || [];
  },

  // 选择
  toggle(e) {
    const id = e.currentTarget.dataset.id;
    const sel = { ...this.data.selected };
    sel[id] = !sel[id];
    if (!sel[id]) delete sel[id];
    const count = Object.keys(sel).length;
    this.setData({ selected: sel, count });
  },
  selectAll() {
    const sel = {};
    this.data.list.forEach(x => { sel[x._id || x.id] = true; });
    this.setData({ selected: sel, count: this.data.list.length });
  },
  clearAll() { this.setData({ selected: {}, count: 0 }); },

  back() { wx.navigateBack(); },

  // 试卷设置弹层
  openSettings() {
    if (!this.data.count) { wx.showToast({ title: '请先选择错题', icon: 'none' }); return; }
    this.setData({ setVisible: true });
  },
  closeSettings() { this.setData({ setVisible: false }); },
  setCols(e)   { this.setData({ 'settings.cols': Number(e.currentTarget.dataset.v) }); },
  setSize(e)   { this.setData({ 'settings.size': e.currentTarget.dataset.v }); },
  setAnswer(e) { this.setData({ 'settings.answerPos': e.currentTarget.dataset.v }); },
  toggleScoreLine() { this.setData({ 'settings.withScoreLine': !this.data.settings.withScoreLine }); },
  setCopies(e) {
    const v = Math.max(1, Math.min(99, Number(e.detail.value) || 1));
    this.setData({ 'settings.copies': v });
  },
  copiesMinus() { this.setData({ 'settings.copies': Math.max(1, this.data.settings.copies - 1) }); },
  copiesPlus()  { this.setData({ 'settings.copies': Math.min(99, this.data.settings.copies + 1) }); },

  async confirmCompose() {
    const ids = Object.keys(this.data.selected);
    if (!ids.length) { wx.showToast({ title: '请先选择错题', icon: 'none' }); return; }
    const s = this.data.settings;
    const settings = {
      cols: s.cols,
      size: s.size,
      withAnswer: s.answerPos !== '不显示',
      answerPos: s.answerPos,
      copies: s.copies,
      withScoreLine: s.withScoreLine
    };
    wx.showLoading({ title: '生成中...' });
    let paperId = '';
    try {
      const r = await C.call('composeAndSave', { wrongIds: ids, settings });
      paperId = r && r.paperId;
    } catch (e) {
      const list = wx.getStorageSync('paperList') || [];
      paperId = 'p' + Date.now();
      list.unshift({ _id: paperId, wrongIds: ids, count: ids.length, settings, createdAt: new Date().toISOString() });
      wx.setStorageSync('paperList', list);
    }
    wx.hideLoading();
    this.setData({ setVisible: false });
    wx.navigateTo({ url: '/pages/print/print?count=' + this.data.count + '&paperId=' + paperId + '&copies=' + s.copies });
  },

  noop() {}
});
