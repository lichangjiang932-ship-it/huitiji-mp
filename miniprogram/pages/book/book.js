const C = require('../../utils/cloud.js');
const G = require('../../utils/grade-state.js');
const { SUBJECTS } = require('../../utils/constants.js');
const { prettyBookName } = require('../../utils/book-name.js');
const R = require('../../utils/routes.js');

Page({
  data: {
    bookId: '',
    bookName: '全科错题本',
    bookDisplayName: '全科错题本',
    cover: 'beige',
    subjects: SUBJECTS,
    activeSub: '语文',
    rawList: [],
    loading: true,
    manageMode: false,
    selected: {},
    selCount: 0,
    showMoveSheet: false,
    booksForMove: [],
    // 全局当前年级 (只读,显示用)
    grade: '不限年级',
    gradeLabel: '年级'
  },
  onLoad(q) {
    if (q && q.id) this.setData({ bookId: q.id });
    if (q && q.name) this.setData({ bookName: decodeURIComponent(q.name) });
    if (q && q.cover) this.setData({ cover: q.cover });
    if (q && q.subject) {
      const s = decodeURIComponent(q.subject);
      const subs = this.data.subjects;
      this.setData({ activeSub: subs.includes(s) ? s : subs[0] });
    }
    this.setData({ bookDisplayName: prettyBookName(this.data.bookName) });
  },
  async onShow() {
    const grade = G.getGrade();
    this.setData({ loading: true, grade, gradeLabel: G.shortLabel(grade) });
    await C.ready();
    try {
      // 服务端把 bookId 和 grade 都过滤掉,减小返回 payload 和分页 RTT
      const gradeWhere = G.whereClause(grade);
      const conds = [];
      if (this.data.bookId && this.data.bookId !== 'all') {
        conds.push({ bookId: this.data.bookId });
      }
      if (gradeWhere) conds.push(gradeWhere);

      let query = C.db().collection('wrongs');
      if (conds.length === 1) query = query.where(conds[0]);
      else if (conds.length > 1) query = query.where(C._().and(conds));

      const rawList = await C.getAll(query.orderBy('createdAt', 'desc'), 500);
      const normDate = arr => arr.map(x => {
        const { iso, label } = C.fmtDate(x.createdAt);
        return { ...x, createdAt: iso, dateStr: label };
      });
      const list = normDate(rawList);
      // 一次 setData 同时更新 rawList + list + loading,减少一次渲染
      const sub = this.data.activeSub;
      this.setData({
        rawList: list,
        list: list.filter(x => (x.subject || '') === sub),
        loading: false
      });
    } catch (e) {
      const raw = wx.getStorageSync('wrongList') || [];
      const scoped = (this.data.bookId && this.data.bookId !== 'all')
        ? raw.filter(x => x.bookId === this.data.bookId)
        : raw;
      const filtered = G.filterList(scoped, grade).map(x => {
        const { iso, label } = C.fmtDate(x.createdAt);
        return { ...x, createdAt: iso, dateStr: label };
      });
      const sub = this.data.activeSub;
      this.setData({
        rawList: filtered,
        list: filtered.filter(x => (x.subject || '') === sub),
        loading: false
      });
    }
  },
  applyFilter() {
    const sub = this.data.activeSub;
    const list = (this.data.rawList || []).filter(x => (x.subject || '') === sub);
    this.setData({ list, loading: false });
  },
  back() { wx.navigateBack(); },

  goChangeCover() {
    if (!this.data.bookId || this.data.bookId === 'all') {
      wx.showToast({ title: '全科本不可改', icon: 'none' });
      return;
    }
    wx.navigateTo({ url: R.changeCover(this.data.bookId, this.data.bookName || '') });
  },

  confirmDelBook() {
    if (!this.data.bookId || this.data.bookId === 'all') {
      wx.showToast({ title: '全科本不可删', icon: 'none' });
      return;
    }
    wx.showModal({
      title: '删除错题本',
      content: `确定删除「${this.data.bookName || '该错题本'}」吗？\n本内错题不会删除, 会归入「全科错题本」。`,
      confirmColor: '#e3504e',
      success: async (r) => {
        if (!r.confirm) return;
        try {
          await C.call('bookOps', { op: 'del', id: this.data.bookId });
          wx.showToast({ title: '已删除' });
          setTimeout(() => wx.navigateBack(), 500);
        } catch (e) {
          wx.showToast({ title: '删除失败', icon: 'none' });
        }
      }
    });
  },

  pickSub(e) {
    this.setData({ activeSub: e.currentTarget.dataset.s }, () => this.applyFilter());
  },
  openItem(e) {
    if (this.data.manageMode) { this.toggleSel(e); return; }
    const id = e.currentTarget.dataset.id;
    wx.navigateTo({ url: '/pages/detail/detail?id=' + id + '&bookId=' + (this.data.bookId || '') });
  },
  enterManage() {
    this.setData({ manageMode: true, selected: {}, selCount: 0 });
  },
  exitManage() {
    this.setData({ manageMode: false, selected: {}, selCount: 0 });
  },
  toggleSel(e) {
    const id = e.currentTarget.dataset.id;
    const sel = { ...this.data.selected };
    sel[id] = !sel[id];
    const selCount = Object.values(sel).filter(Boolean).length;
    this.setData({ selected: sel, selCount });
  },
  selAll() {
    const sel = {};
    this.data.list.forEach(x => sel[x._id || x.id] = true);
    this.setData({ selected: sel, selCount: this.data.list.length });
  },
  clearSel() { this.setData({ selected: {}, selCount: 0 }); },
  async batchDel() {
    if (!this.data.selCount) return;
    const r = await new Promise(res => wx.showModal({
      title: '删除错题',
      content: `确定删除选中的 ${this.data.selCount} 道错题？`,
      confirmColor: '#e3504e',
      success: res
    }));
    if (!r.confirm) return;
    const ids = Object.entries(this.data.selected).filter(([,v]) => v).map(([k]) => k);
    wx.showLoading({ title: '删除中...' });
    try {
      await C.call('delWrong', { ids });
    } catch (e) {
      const list = (wx.getStorageSync('wrongList') || []).filter(x => !ids.includes(x._id || x.id));
      wx.setStorageSync('wrongList', list);
    }
    wx.hideLoading();
    wx.showToast({ title: '已删除' });
    this.exitManage();
    this.onShow();
  },
  async openMoveSheet() {
    if (!this.data.selCount) return;
    let books = [];
    try {
      // 小程序端单次 .get() 上限 20；用 getAll 拉全，避免错题本多于 20 本时"移动到"弹层缺本。
      books = await C.getAll(C.db().collection('books').orderBy('sort', 'asc'), 200);
    } catch (e) {
      books = wx.getStorageSync('books') || [];
    }
    books = books.filter(b => (b._id || b.id) !== this.data.bookId);
    if (!books.length) { wx.showToast({ title: '没有其他错题本', icon: 'none' }); return; }
    this.setData({ booksForMove: books, showMoveSheet: true });
  },
  closeMoveSheet() { this.setData({ showMoveSheet: false }); },
  async moveTo(e) {
    const targetId = e.currentTarget.dataset.id;
    const ids = Object.entries(this.data.selected).filter(([,v]) => v).map(([k]) => k);
    wx.showLoading({ title: '移动中...' });
    try {
      await C.call('moveWrong', { ids, targetBookId: targetId });
    } catch (e) {
      const list = (wx.getStorageSync('wrongList') || []).map(x =>
        ids.includes(x._id || x.id) ? { ...x, bookId: targetId } : x
      );
      wx.setStorageSync('wrongList', list);
    }
    wx.hideLoading();
    wx.showToast({ title: '已移动' });
    this.setData({ showMoveSheet: false });
    this.exitManage();
    this.onShow();
  },
  goShoot() { wx.navigateTo({ url: '/pages/shoot/shoot?mode=wrong&bookId=' + this.data.bookId }); },
  share() { wx.showShareMenu(); wx.showToast({ title: '右上角分享', icon: 'none' }); }
});
