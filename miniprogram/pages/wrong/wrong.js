const app = getApp();
const C = require('../../utils/cloud.js');
const { normalizeGrade, gradeStem } = require('../../utils/grade.js');

Page({
  data: {
    subjects: [],
    activeSubject: '语文',
    grade: '不限年级',
    source: '错题来源',
    time: '收集时间',
    practice: '练习次数',
    rawList: [],
    list: [],
    loading: true,

    // 选择模式
    selectMode: false,
    selected: {},
    selectedCount: 0,

    // 弹层
    popKey: '',
    popOptions: [],
    gpVisible: false,
    psVisible: false
  },
  onLoad(q) {
    if (q && q.compose === '1') this._autoCompose = true;
  },
  async onShow() {
    this.setData({
      subjects: (app.globalData && app.globalData.subjects) || ['语文','数学','英语','物理','化学','生物','政治','历史','地理'],
      loading: true
    });
    await this.refresh();
    if (this._autoCompose) {
      this._autoCompose = false;
      if (this.data.list.length) this.setData({ selectMode: true });
      else wx.showToast({ title: '还没有错题哦', icon: 'none' });
    }
  },
  async refresh() {
    await C.ready();
    const sub = this.data.activeSubject;
    let list = [];
    try {
      list = await C.getAll(
        C.db().collection('wrongs').where({ subject: sub }).orderBy('createdAt','desc'),
        500
      );
    } catch (e) {
      list = (wx.getStorageSync('wrongList') || []).filter(x => x.subject === sub);
    }
    this.setData({ rawList: list }, () => this.applyFilter());
  },

  applyFilter() {
    let list = [...(this.data.rawList || [])];
    const { grade, source, time, practice } = this.data;

    if (grade && grade !== '不限年级' && grade !== '全部' && grade !== '年级') {
      const key = normalizeGrade(grade);
      const stem = gradeStem(grade);
      list = list.filter(x => {
        if (!x.grade) return false;
        const g = normalizeGrade(x.grade);
        return g === key || g.startsWith(key) || g.startsWith(stem);
      });
    }
    if (source && source !== '错题来源' && source !== '全部') {
      list = list.filter(x => x.source === source);
    }
    if (time && time !== '收集时间' && time !== '全部') {
      const now = Date.now();
      const day = 86400 * 1000;
      const span = { '今日': day, '7天内': 7*day, '本周': 7*day, '本月': 30*day }[time];
      if (span) {
        list = list.filter(x => {
          const t = x.createdAt ? new Date(x.createdAt).getTime() : 0;
          return now - t < span;
        });
      }
    }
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

    // 选择态保留：被筛掉的自动去掉
    const ids = new Set(list.map(x => x._id || x.id));
    const sel = {};
    Object.entries(this.data.selected).forEach(([k, v]) => {
      if (v && ids.has(k)) sel[k] = true;
    });
    this.setData({ list, loading: false, selected: sel, selectedCount: Object.keys(sel).length });
  },

  pickSubject(e) {
    this.setData({ activeSubject: e.currentTarget.dataset.s, loading: true });
    this.refresh();
  },

  openPop(e) {
    const k = e.currentTarget.dataset.k;
    if (k === 'grade') { this.setData({ gpVisible: true }); return; }
    this.setData({ popKey: k, popOptions: this.optionsFor(k) });
  },
  closePop() { this.setData({ popKey: '' }); },
  pickPopOption(e) {
    const v = e.currentTarget.dataset.v;
    this.setData({ [this.data.popKey]: v, popKey: '' }, () => this.applyFilter());
  },
  onGradePick(e) {
    this.setData({ grade: e.detail.value, gpVisible: false }, () => this.applyFilter());
  },
  onGradeClose() { this.setData({ gpVisible: false }); },

  optionsFor(k) {
    return {
      source:   ['全部','框选','拍照','随堂测验','单元测试','期中考试','期末考试','课后练习','校外辅导'],
      time:     ['全部','7天内','今日','本周','本月'],
      practice: ['全部','练习0次','练习1次','练习2次','练习2次+']
    }[k] || [];
  },

  goShoot() { wx.navigateTo({ url: '/pages/shoot/shoot?mode=wrong' }); },

  // 进入/退出选择模式
  enterSelect() {
    if (!this.data.list.length) { wx.showToast({ title: '还没有错题哦', icon: 'none' }); return; }
    this.setData({ selectMode: true });
  },
  exitSelect() { this.setData({ selectMode: false, selected: {}, selectedCount: 0 }); },

  toggleItem(e) {
    const id = e.currentTarget.dataset.id;
    if (!this.data.selectMode) {
      // 非选择模式: 跳错题详情页
      wx.navigateTo({ url: '/pages/detail/detail?id=' + id });
      return;
    }
    const sel = { ...this.data.selected };
    if (sel[id]) delete sel[id]; else sel[id] = true;
    this.setData({ selected: sel, selectedCount: Object.keys(sel).length });
  },
  toggleAll() {
    const allChecked = this.data.list.length > 0 && this.data.selectedCount === this.data.list.length;
    if (allChecked) {
      this.setData({ selected: {}, selectedCount: 0 });
    } else {
      const sel = {};
      this.data.list.forEach(x => { sel[x._id || x.id] = true; });
      this.setData({ selected: sel, selectedCount: this.data.list.length });
    }
  },

  // 试卷设置弹层
  openPaperSettings() {
    if (!this.data.selectedCount) {
      wx.showToast({ title: '请先选择错题', icon: 'none' });
      return;
    }
    this.setData({ psVisible: true });
  },
  onPsClose() { this.setData({ psVisible: false }); },
  async onPsConfirm(e) {
    const settings = e.detail;
    const ids = Object.keys(this.data.selected);
    wx.showLoading({ title: '生成中...' });
    let paperId = '';
    try {
      const r = await C.call('composeAndSave', { wrongIds: ids, settings });
      paperId = r && r.paperId;
    } catch (err) {
      const list = wx.getStorageSync('paperList') || [];
      paperId = 'p' + Date.now();
      list.unshift({
        _id: paperId, wrongIds: ids, count: ids.length, settings,
        createdAt: new Date().toISOString()
      });
      wx.setStorageSync('paperList', list);
    }
    wx.hideLoading();
    this.setData({ psVisible: false, selectMode: false, selected: {}, selectedCount: 0 });
    wx.navigateTo({
      url: '/pages/print/print?count=' + ids.length + '&paperId=' + paperId + '&copies=' + (settings.copies || 1)
    });
  }
});
