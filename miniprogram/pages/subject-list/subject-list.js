const C = require('../../utils/cloud.js');
const G = require('../../utils/grade-state.js');
Page({
  data: {
    subject: '',
    type: 'paper',  // paper | wrong
    grade: '不限年级',
    gradeLabel: '年级',
    list: [],
    loading: true
  },
  async onLoad(q) {
    if (q) {
      this.setData({
        subject: q.subject || '语文',
        type: q.type || 'paper'
      });
    }
    wx.setNavigationBarTitle({ title: this.data.subject });
  },
  async onShow() {
    // 每次返回都重读全局年级,跟随其他页同步
    const grade = G.getGrade();
    this.setData({ grade, gradeLabel: G.shortLabel(grade) });
    await this.refresh();
  },
  async refresh() {
    this.setData({ loading: true });
    await C.ready();
    const isPaper = this.data.type === 'paper';
    try {
      const col = isPaper ? 'papers' : 'wrongs';
      // 试卷集合走 wherePapersClause(支持混合卷 gradeBases 数组匹配)
      const gradeWhere = isPaper ? G.wherePapersClause(this.data.grade) : G.whereClause(this.data.grade);
      const _ = C._();
      const where = gradeWhere
        ? _.and([{ subject: this.data.subject }, gradeWhere])
        : { subject: this.data.subject };
      const normDate = arr => arr.map(x => {
        const { iso, label } = C.fmtDate(x.createdAt);
        return { ...x, createdAt: iso, dateStr: label };
      });
      const r = await C.db().collection(col).where(where).orderBy('createdAt','desc').limit(50).get();
      this.setData({ list: normDate(r.data), loading: false });
    } catch (e) {
      const local = isPaper
        ? (wx.getStorageSync('paperList') || [])
        : (wx.getStorageSync('wrongList') || []).filter(x => x.subject === this.data.subject);
      const normDate = arr => arr.map(x => {
        const { iso, label } = C.fmtDate(x.createdAt);
        return { ...x, createdAt: iso, dateStr: label };
      });
      this.setData({ list: normDate(G.filterList(local, this.data.grade)), loading: false });
    }
  },
  back() { wx.navigateBack(); },
  pickGrade() { this.setData({ gpVisible: true }); },
  onGradePick(e) {
    const v = e.detail.value;
    G.setGrade(v);
    this.setData({ grade: v, gradeLabel: G.shortLabel(v), gpVisible: false });
    this.refresh();
  },
  onGradeClose() { this.setData({ gpVisible: false }); },
  goShoot() { wx.navigateTo({ url: '/pages/shoot/shoot' }); },
  open(e) {
    const id = e.currentTarget.dataset.id;
    wx.navigateTo({ url: '/pages/detail/detail?id=' + id });
  }
});
