const C = require('../../utils/cloud.js');
const G = require('../../utils/grade-state.js');
const PaperCache = require('../../utils/paper-cache.js');
const R = require('../../utils/routes.js');
const { friendly } = require('../../utils/err-msg.js');

Page({
  data: {
    grade: '不限年级',
    gradeLabel: '年级',
    list: [],
    loading: true,
    gpVisible: false
  },
  onShow() {
    // 每次可见都重读全局年级并重查：print 页删卷 / 新组卷后返回本页要能反映最新
    const grade = G.getGrade();
    this.setData({ grade, gradeLabel: G.shortLabel(grade) });
    this.refresh();
  },
  async refresh() {
    this.setData({ loading: true });
    try { await C.ready(); } catch (e) { /* 隐私未同意等：ready() reject 不能变成未处理的 rejection 卡死 loading */ }
    try {
      // 试卷是跨学科集合，不按学科过滤（混合卷 subject=''，按学科查会全部漏掉）；
      // 仅按当前年级过滤，走 wherePapersClause（支持混合卷 gradeBases 数组匹配）。
      const gradeWhere = G.wherePapersClause(this.data.grade);
      const query = gradeWhere
        ? C.db().collection('papers').where(gradeWhere)
        : C.db().collection('papers');
      // 单次 .get() 上限 20，走 getAll 分页拉全（与 subject-list 同口径）。
      const rows = await C.getAll(query.orderBy('createdAt', 'desc'), 200);
      PaperCache.merge(rows || []);
      this.setData({ list: this._normalize(rows), loading: false });
    } catch (e) {
      // 云开发不可用 → 走本地 paperList 镜像，再按年级本地过滤
      const local = G.filterList(PaperCache.get(), this.data.grade);
      this.setData({ list: this._normalize(local), loading: false });
    }
  },
  // 日期规范化 + 学科标签（混合卷显示「综合」，单科显示科目名）
  _normalize(arr) {
    return (arr || []).map(x => {
      const { iso, label } = C.fmtDate(x.createdAt);
      const subs = Array.isArray(x.subjects) ? x.subjects.filter(Boolean) : [];
      const subjectLabel = x.subject || (subs.length > 1 ? '综合' : (subs[0] || ''));
      return { ...x, createdAt: iso, dateStr: label, subjectLabel };
    });
  },
  pickGrade() { this.setData({ gpVisible: true }); },
  onGradePick(e) {
    const v = e.detail.value;
    G.setGrade(v);
    this.setData({ grade: v, gradeLabel: G.shortLabel(v), gpVisible: false });
    this.refresh();
  },
  onGradeClose() { this.setData({ gpVisible: false }); },
  open(e) {
    const id = e.currentTarget.dataset.id;
    if (!id) return;
    wx.navigateTo({ url: R.printPaper(id) });
  },
  longpressItem(e) {
    const { id, title } = e.currentTarget.dataset || {};
    if (!id) return;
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
              PaperCache.remove(id);
              wx.showToast({ title: '已删除' });
              this.refresh();
            } catch (err) {
              wx.showToast({ title: friendly(err) || '删除失败', icon: 'none' });
            }
          }
        });
      }
    });
  },
  goShoot() { wx.navigateTo({ url: R.shootCompose() }); },
  onShareAppMessage() {
    return { title: '我用错题匠一键组了一套错题卷', path: '/packageTool/papers/papers' };
  }
});
