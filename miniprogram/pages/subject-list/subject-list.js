const C = require('../../utils/cloud.js');
const G = require('../../utils/user-grade.js');
Page({
  data: {
    subject: '',
    type: 'paper',  // paper | wrong
    grade: '一年级上',
    list: [],
    loading: true
  },
  async onLoad(q) {
    if (q) {
      this.setData({
        subject: q.subject || '语文',
        type: q.type || 'paper',
        grade: q.grade || G.getGrade()
      });
    }
    wx.setNavigationBarTitle({ title: this.data.subject });
    await this.refresh();
  },
  async refresh() {
    this.setData({ loading: true });
    await C.ready();
    try {
      const col = this.data.type === 'paper' ? 'papers' : 'wrongs';
      const gradeWhere = G.whereClause(this.data.grade);
      const _ = C._();
      const where = gradeWhere
        ? _.and([{ subject: this.data.subject }, gradeWhere])
        : { subject: this.data.subject };
      const r = await C.db().collection(col).where(where).orderBy('createdAt','desc').limit(50).get();
      this.setData({ list: r.data, loading: false });
    } catch (e) {
      const local = this.data.type === 'paper'
        ? (wx.getStorageSync('paperList') || [])
        : (wx.getStorageSync('wrongList') || []).filter(x => x.subject === this.data.subject);
      this.setData({ list: G.filterList(local, this.data.grade), loading: false });
    }
  },
  back() { wx.navigateBack(); },
  pickGrade() { this.setData({ gpVisible: true }); },
  onGradePick(e) {
    G.setGrade(e.detail.value);
    this.setData({ grade: e.detail.value, gpVisible: false });
    this.refresh();
  },
  onGradeClose() { this.setData({ gpVisible: false }); },
  goShoot() { wx.navigateTo({ url: '/pages/shoot/shoot' }); },
  open(e) {
    const id = e.currentTarget.dataset.id;
    wx.navigateTo({ url: '/pages/detail/detail?id=' + id });
  }
});
