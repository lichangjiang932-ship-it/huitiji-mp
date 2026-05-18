const app = getApp();
const C = require('../../utils/cloud.js');
const { normalizeGrade, gradeStem } = require('../../utils/grade.js');

// 年级弹窗的分类数据（按视频）
const GRADE_GROUPS = {
  '小学': ['一年级 上学期','一年级 下学期','二年级 上学期','二年级 下学期','三年级 上学期','三年级 下学期','四年级 上学期','四年级 下学期','五年级 上学期','五年级 下学期','六年级 上学期','六年级 下学期'],
  '中学': ['初一 上学期','初一 下学期','初二 上学期','初二 下学期','初三 上学期','初三 下学期'],
  '高中': ['高一 上学期','高一 下学期','高二 上学期','高二 下学期','高三 上学期','高三 下学期'],
  '大学': ['大一','大二','大三','大四','研究生'],
  '其他': ['考研','考公务员','考教师证','司法考试','注册会计师','其他年级']
};

Page({
  data: {
    subjects: [],
    activeSubject: '语文',

    // 4 个筛选默认值（贴视频）
    grade: '高三 下学期',
    source: '单元测试',
    time: '7天内',
    timeOrder: '由近及远',
    practice: '全部',

    // 显示在筛选条上的短文案
    gradeLabel: '高三下',
    sourceLabel: '单元测试',
    timeLabel: '7天内',
    practiceLabel: '练习次数',

    rawList: [],
    list: [],
    loading: true,

    // 选择模式
    selectMode: false,
    selected: {},
    selectedCount: 0,

    // 4 个弹窗 (只显示一个)
    popKey: '',
    // 年级弹窗
    gradeGroups: ['小学','中学','高中','大学','其他'],
    activeGradeGroup: '高中',
    gradeList: GRADE_GROUPS['高中'],
    // 来源弹窗
    sourceOptions: ['默认错题本','随堂测验','单元测试','期中考试','期末考试','课后练习','校外辅导'],
    // 时间弹窗
    timeOptions: ['全部','7天内','15天内','30天内','自定义'],
    timeOrders: ['由近及远','由远及近'],
    // 练习次数
    practiceOptions: ['全部','练习0次','练习1次','练习2次','练习2次+'],

    psVisible: false
  },

  onLoad(q) {
    if (q && q.compose === '1') this._autoCompose = true;
    if (q && q.subject) this.setData({ activeSubject: q.subject });
  },

  async onShow() {
    this.setData({
      subjects: (app.globalData && app.globalData.subjects) || ['语文','数学','英语','物理','化学','生物','政治','历史','地理','信息技术','其他'],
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
    const { grade, source, time, timeOrder, practice } = this.data;

    // 年级
    if (grade && grade !== '不限年级' && grade !== '全部') {
      const key = normalizeGrade(grade);
      const stem = gradeStem(grade);
      list = list.filter(x => {
        if (!x.grade) return false;
        const g = normalizeGrade(x.grade);
        return g === key || g.startsWith(key) || g.startsWith(stem);
      });
    }
    // 来源
    if (source && source !== '错题来源' && source !== '全部' && source !== '默认错题本') {
      list = list.filter(x => x.source === source);
    }
    // 时间
    if (time && time !== '收集时间' && time !== '全部' && time !== '自定义') {
      const now = Date.now();
      const day = 86400 * 1000;
      const span = { '7天内': 7*day, '15天内': 15*day, '30天内': 30*day }[time];
      if (span) {
        list = list.filter(x => {
          const t = x.createdAt ? new Date(x.createdAt).getTime() : 0;
          return now - t < span;
        });
      }
    }
    // 排序
    if (timeOrder === '由远及近') {
      list.sort((a,b)=> new Date(a.createdAt||0) - new Date(b.createdAt||0));
    } else {
      list.sort((a,b)=> new Date(b.createdAt||0) - new Date(a.createdAt||0));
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

    // 选择态保留
    const ids = new Set(list.map(x => x._id || x.id));
    const sel = {};
    Object.entries(this.data.selected).forEach(([k, v]) => {
      if (v && ids.has(k)) sel[k] = true;
    });

    this.setData({
      list,
      loading: false,
      selected: sel,
      selectedCount: Object.keys(sel).length,
      gradeLabel: this._shortGrade(grade),
      sourceLabel: source === '默认错题本' ? '错题来源' : source,
      timeLabel: time === '全部' ? '收集时间' : time,
      practiceLabel: practice === '全部' ? '练习次数' : practice
    });
  },

  // "高三 下学期" → "高三下"
  _shortGrade(g) {
    if (!g) return '年级';
    return g.replace(/\s/g, '').replace('上学期','上').replace('下学期','下');
  },

  pickSubject(e) {
    this.setData({ activeSubject: e.currentTarget.dataset.s, loading: true });
    this.refresh();
  },

  // === 4 种筛选弹窗 ===
  openPop(e) {
    const k = e.currentTarget.dataset.k;
    this.setData({ popKey: k });
  },
  closePop() { this.setData({ popKey: '' }); },

  // 年级弹窗 - 切分类
  switchGradeGroup(e) {
    const g = e.currentTarget.dataset.g;
    this.setData({ activeGradeGroup: g, gradeList: GRADE_GROUPS[g] || [] });
  },
  pickGrade(e) {
    const v = e.currentTarget.dataset.v;
    this.setData({ grade: v, popKey: '' }, () => this.applyFilter());
  },

  // 来源
  pickSource(e) {
    const v = e.currentTarget.dataset.v;
    this.setData({ source: v, popKey: '' }, () => this.applyFilter());
  },

  // 时间
  pickTime(e) {
    const v = e.currentTarget.dataset.v;
    if (v === '自定义') {
      // TODO: 弹日期范围选择器
      wx.showToast({ title: '自定义区间开发中', icon: 'none' });
      this.setData({ popKey: '' });
      return;
    }
    this.setData({ time: v, popKey: '' }, () => this.applyFilter());
  },
  pickTimeOrder(e) {
    const v = e.currentTarget.dataset.v;
    this.setData({ timeOrder: v }, () => this.applyFilter());
  },

  // 练习次数
  pickPractice(e) {
    const v = e.currentTarget.dataset.v;
    this.setData({ practice: v, popKey: '' }, () => this.applyFilter());
  },

  goShoot() { wx.navigateTo({ url: '/pages/shoot/shoot?mode=wrong' }); },

  // 选择模式
  enterSelect() {
    if (!this.data.list.length) { wx.showToast({ title: '还没有错题哦', icon: 'none' }); return; }
    this.setData({ selectMode: true });
  },
  exitSelect() { this.setData({ selectMode: false, selected: {}, selectedCount: 0 }); },

  toggleItem(e) {
    const id = e.currentTarget.dataset.id;
    if (!this.data.selectMode) {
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
