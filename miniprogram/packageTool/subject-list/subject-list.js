const C = require('../../utils/cloud.js');
const G = require('../../utils/grade-state.js');
const PaperCache = require('../../utils/paper-cache.js');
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
      // 小程序端单次 .get() 上限 20，旧写法 limit(50).get() 会让该学科列表最多显示 20 条；走 getAll 分页拉全。
      const rows = await C.getAll(C.db().collection(col).where(where).orderBy('createdAt','desc'), 200);
      if (isPaper) PaperCache.merge(rows || []);
      this.setData({ list: normDate(rows), loading: false });
    } catch (e) {
      const local = isPaper
        ? PaperCache.get()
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
    // 试卷打开 print 页, 错题打开 detail 页
    if (this.data.type === 'paper') {
      wx.navigateTo({ url: '/packageTool/print/print?paperId=' + id });
    } else {
      wx.navigateTo({ url: '/pages/detail/detail?id=' + id });
    }
  },
  longpressItem(e) {
    const { id, title } = e.currentTarget.dataset || {};
    if (!id) return;
    // 目前只为 paper 类型提供长按删除 (错题删除在 detail 页内已有)
    if (this.data.type !== 'paper') return;
    wx.showActionSheet({
      itemList: ['删除该组卷'],
      success: (r) => {
        if (r.tapIndex !== 0) return;
        wx.showModal({
          title: '删除组卷',
          content: `确定删除「${title || '这份试卷'}」吗？\n会同步清掉云端 PDF 文件，本动作不可恢复。`,
          confirmColor: '#e3504e',
          success: async (mr) => {
            if (!mr.confirm) return;
            try {
              const rsp = await C.call('delPaper', { id });
              if (!rsp || !rsp.ok) throw new Error((rsp && rsp.msg) || '删除失败');
              wx.showToast({ title: '已删除' });
              this.refresh();
            } catch (err) {
              wx.showToast({ title: (err && err.message) || '删除失败', icon: 'none' });
            }
          }
        });
      }
    });
  }
});
