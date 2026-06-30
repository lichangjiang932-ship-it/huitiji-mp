const C = require('../../utils/cloud.js');
const G = require('../../utils/grade-state.js');
const { SUBJECTS } = require('../../utils/constants.js');
const { prettyBookName } = require('../../utils/book-name.js');
const R = require('../../utils/routes.js');

// 本页列表只渲染 标题/学科/日期(dateStr)，不展示 AI 讲解/步骤/原文等大字段。
// 默认 getAll 会拉全字段(含 aiAnswer/aiExplain/aiSteps/aiPlan/ocrText/knowledge，单条可达数十 KB)，
// setData 整列过桥负载暴增 → 录入错题后 redirect 进本页"最后一下"明显卡顿。
// 只投影列表所需字段，既减小网络 payload 又显著缩短 setData 渲染耗时。
const BOOK_LIST_FIELDS = {
  _id: true, id: true, title: true, subject: true, createdAt: true
};

Page({
  data: {
    bookId: '',
    bookName: '全科错题本',
    bookDisplayName: '全科错题本',
    cover: 'beige',
    subjects: SUBJECTS,
    activeSub: '语文',
    // 是否「全科错题本」：只有它需要学科切换 tabs；单科本子（哪一科就只有那一科）不显示
    isAllBook: true,
    // rawList（过滤前全集）挂 this._rawList，不进 data：避免大数组每次 setData 过 IPC。
    // 列表窗口化（虚拟滚动 lite，与 pages/wrong 同款）：_filtered 全集存实例不过桥，list 只渲染前 windowSize 条
    list: [],
    windowSize: 30,
    windowStep: 30,
    hasMore: false,
    filteredCount: 0,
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
    // 单科本子（有真实 id 且非 'all'）不显示学科 tabs；'all' 或无 id 才是全科本
    const isAllBook = !(q && q.id) || q.id === 'all';
    this.setData({ isAllBook });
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
    // 每次可见都重查（不做"脏标记跳过"缓存）：detail 页可删题/AI 补标题后 navigateBack 回本页，
    // 本页无法感知这些跨页变更，缓存跳过会展示已删除的题（2026-06-11 外部修改引入过此回归）。
    // 性能由 BOOK_LIST_FIELDS 字段投影保障（payload 已极小），无需再省这一次查询。
    const grade = G.getGrade();
    this.setData({ grade, gradeLabel: G.shortLabel(grade) });
    this.setData({ loading: true });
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

      const rawList = await C.getAll(query.orderBy('createdAt', 'desc').field(BOOK_LIST_FIELDS), 500);
      const normDate = arr => arr.map(x => {
        const { iso, label } = C.fmtDate(x.createdAt);
        return { ...x, createdAt: iso, dateStr: label };
      });
      const list = normDate(rawList);
      // rawList 落定后由 applyFilter 统一做学科过滤 + 窗口化（与 catch 降级路径同源，避免两套切片逻辑分叉）
      this._rawList = list; this.applyFilter();
    } catch (e) {
      const raw = wx.getStorageSync('wrongList') || [];
      const scoped = (this.data.bookId && this.data.bookId !== 'all')
        ? raw.filter(x => x.bookId === this.data.bookId)
        : raw;
      const filtered = G.filterList(scoped, grade).map(x => {
        const { iso, label } = C.fmtDate(x.createdAt);
        return { ...x, createdAt: iso, dateStr: label };
      });
      this._rawList = filtered; this.applyFilter();
    }
  },
  applyFilter() {
    const sub = this.data.activeSub;
    // 单科本子：本子里就一个学科，直接全展示，不按学科过滤；
    // 全科本：按当前 tab 学科过滤。全集存实例不过桥；list 只渲染前 windowSize 条，余量上滑续载
    const full = this.data.isAllBook
      ? (this._rawList || []).filter(x => (x.subject || '') === sub)
      : (this._rawList || []);
    this._filtered = full;
    const win = this.data.windowSize || 30;
    const sliced = full.slice(0, win);
    this.setData({
      list: sliced,
      hasMore: full.length > sliced.length,
      filteredCount: full.length,
      loading: false
    });
  },

  // 上滑加载下一批（与 pages/wrong 同款窗口化）
  loadMore() {
    if (!this.data.hasMore) return;
    const cur = this.data.list.length;
    const full = this._filtered || [];
    const next = Math.min(cur + (this.data.windowStep || 30), full.length);
    if (next <= cur) return;
    this.setData({ list: full.slice(0, next), hasMore: next < full.length });
  },
  onReachBottom() { this.loadMore(); },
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
  // 长按错题：进入管理(多选)模式并选中当前项。微信里 longpress 触发后不会再触发 tap，与 openItem 不冲突。
  onItemLongPress(e) {
    const id = e.currentTarget.dataset.id;
    if (!id) return;
    const sel = { ...this.data.selected };
    sel[id] = true; // 长按恒为选中，避免长按已选项反而取消
    this.setData({
      manageMode: true,
      selected: sel,
      selCount: Object.values(sel).filter(Boolean).length
    });
    wx.vibrateShort({ type: 'light', fail: () => {} }); // 轻振动反馈，符合长按多选手感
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
    // 全选作用于当前学科全集（含未渲染的窗口外项），不只是已渲染的 list
    const full = this._filtered || this.data.list;
    const sel = {};
    full.forEach(x => sel[x._id || x.id] = true);
    this.setData({ selected: sel, selCount: full.length });
  },
  clearSel() { this.setData({ selected: {}, selCount: 0 }); },
  async batchDel() {
    if (!this.data.selCount) return;
    const r = await new Promise(res => wx.showModal({
      title: '删除错题',
      content: `确定删除选中的 ${this.data.selCount} 道错题？`,
      confirmColor: '#e3504e',
      success: res,
      fail() { res({ confirm: false }); }
    }));
    if (!r.confirm) return;
    const ids = Object.entries(this.data.selected).filter(([,v]) => v).map(([k]) => k);
    wx.showLoading({ title: '删除中...' });
    let cloudOk = true;
    try {
      await C.call('delWrong', { ids });
    } catch (e) {
      cloudOk = false;
      const list = (wx.getStorageSync('wrongList') || []).filter(x => !ids.includes(x._id || x.id));
      wx.setStorageSync('wrongList', list);
    }
    wx.hideLoading();
    wx.showToast({ title: cloudOk ? '已删除' : '已从本地删除，联网后同步', icon: 'none' });
    this.exitManage();
    this.onShow();
  },
  async openMoveSheet() {
    if (!this.data.selCount) return;
    let books = [];
    try {
      books = await C.getAll(C.db().collection('books').orderBy('sort', 'asc'), 500);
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
