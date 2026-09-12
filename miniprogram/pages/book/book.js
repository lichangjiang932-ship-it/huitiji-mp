const C = require('../../utils/cloud.js');
const G = require('../../utils/grade-state.js');
const { SUBJECTS, QUESTION_TYPES } = require('../../utils/constants.js');
const { prettyBookName } = require('../../utils/book-name.js');
const R = require('../../utils/routes.js');
const { friendly } = require('../../utils/err-msg.js');
const Log = require('../../utils/log.js');

// 本页列表只渲染 标题/学科/日期(dateStr)，不展示 AI 讲解/步骤/原文等大字段。
// 默认 getAll 会拉全字段(含 aiAnswer/aiExplain/aiSteps/aiPlan/ocrText/knowledge，单条可达数十 KB)，
// setData 整列过桥负载暴增 → 录入错题后 redirect 进本页"最后一下"明显卡顿。
// 只投影列表所需字段，既减小网络 payload 又显著缩短 setData 渲染耗时。
// questionType/knowledgePoints 为「筛选」所需（题型短串 + ≤5 个短串数组，payload 仍小）。
const BOOK_LIST_FIELDS = {
  _id: true, id: true, title: true, subject: true, createdAt: true,
  questionType: true, knowledgePoints: true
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
    gradeLabel: '年级',
    // ===== 筛选：按题型 + 知识点，帮学生集中练某一类错题 =====
    filterVisible: false,        // 筛选面板开关
    QUESTION_TYPES,              // 题型选项（面板渲染用）
    kpOptions: [],              // 当前本子内出现过的知识点（打开面板时动态拉）
    filterType: '',             // 选中的题型（''=全部）
    filterKp: '',               // 选中的知识点（''=全部）
    filterActive: false         // 有任一筛选时高亮「筛选」按钮 + 显示筛选态 chips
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
    try { await C.ready(); } catch (e) { /* 隐私未同意等：ready() reject 不能变成未处理的 rejection 卡死 loading */ }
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
    let full = this.data.isAllBook
      ? (this._rawList || []).filter(x => (x.subject || '') === sub)
      : (this._rawList || []);
    // 叠加筛选：题型精确匹配；知识点命中数组任一项（老题无 knowledgePoints → 选具体知识点时被排除，符合「集中练某点」）
    const { filterType, filterKp } = this.data;
    if (filterType) full = full.filter(x => x.questionType === filterType);
    if (filterKp) full = full.filter(x => Array.isArray(x.knowledgePoints) && x.knowledgePoints.includes(filterKp));
    this._filtered = full;
    const win = this.data.windowSize || 30;
    const sliced = full.slice(0, win);
    this.setData({
      list: sliced,
      hasMore: full.length > sliced.length,
      filteredCount: full.length,
      filterActive: !!(filterType || filterKp),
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
          const result = await C.call('bookOps', { op: 'del', id: this.data.bookId });
          if (!result || result.ok !== true) {
            const error = new Error((result && result.msg) || 'book_delete_failed');
            error.code = result && result.code;
            throw error;
          }
          wx.showToast({ title: '已删除' });
          setTimeout(() => wx.navigateBack(), 500);
        } catch (e) {
          wx.showToast({ title: friendly(e), icon: 'none' });
        }
      }
    });
  },

  pickSub(e) {
    // 切学科时清掉知识点筛选（知识点按学科聚合，跨学科选中项通常不存在）；题型跨学科通用，保留
    this.setData({ activeSub: e.currentTarget.dataset.s, filterKp: '' }, () => this.applyFilter());
  },
  openItem(e) {
    if (this.data.manageMode) { this.toggleSel(e); return; }
    const id = e.currentTarget.dataset.id;
    wx.navigateTo({ url: R.detail(id, this.data.bookId || '') });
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
    // callOk：云端 {ok:false}（限流/非本人/注销中/云文件删不掉）必须走失败分支。
    // 原实现只捕异常，且失败文案承诺「联网后同步」——项目里并不存在删除补偿队列，
    // 这句话是空头支票；现在直接告知失败并停在当前页，让用户看到真实状态。
    try {
      await C.callOk('delWrong', { ids });
    } catch (e) {
      wx.hideLoading();
      Log.warn('[book] batchDel 失败', e);
      wx.showModal({ title: '删除失败', content: friendly(e) || '云端删除失败，请稍后重试', showCancel: false });
      return;
    }
    wx.hideLoading();
    wx.showToast({ title: '已删除', icon: 'none' });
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
    // callOk：同 batchDel。原来只捕异常，云端拒绝（book_deleting / 目标本非本人 / 限流）
    // 也照 toast「已移动」，用户下次进页题还在原处。
    try {
      await C.callOk('moveWrong', { ids, targetBookId: targetId });
    } catch (err) {
      wx.hideLoading();
      Log.warn('[book] moveTo 失败', err);
      wx.showModal({ title: '移动失败', content: friendly(err) || '云端移动失败，请稍后重试', showCancel: false });
      return;
    }
    wx.hideLoading();
    wx.showToast({ title: '已移动' });
    this.setData({ showMoveSheet: false });
    this.exitManage();
    this.onShow();
  },
  goShoot() { wx.navigateTo({ url: R.shootWrong(this.data.bookId) }); },

  // ===== 筛选：题型 + 知识点 =====
  // 打开面板时动态拉当前本子（+学科+年级）内出现过的知识点，供选择。
  async openFilter() {
    this.setData({ filterVisible: true });
    await this._loadKpOptions();
  },
  closeFilter() { this.setData({ filterVisible: false }); },
  // 点题型 chip：再点已选项即取消（回到「全部题型」）
  pickType(e) {
    const v = e.currentTarget.dataset.v;
    this.setData({ filterType: this.data.filterType === v ? '' : v }, () => this.applyFilter());
  },
  // 点知识点 chip：再点已选项即取消
  pickKp(e) {
    const v = e.currentTarget.dataset.v;
    this.setData({ filterKp: this.data.filterKp === v ? '' : v }, () => this.applyFilter());
  },
  clearFilter() {
    this.setData({ filterType: '', filterKp: '' }, () => this.applyFilter());
  },
  // 「全部题型」/「全部知识点」chip：只清对应一个维度
  clearFilterType() {
    if (!this.data.filterType) return;
    this.setData({ filterType: '' }, () => this.applyFilter());
  },
  clearFilterKp() {
    if (!this.data.filterKp) return;
    this.setData({ filterKp: '' }, () => this.applyFilter());
  },
  // 拉当前 scope（bookId + 学科 + 年级）内所有 knowledgePoints，去重排序（照 wrong._loadKpOptions，scope 收窄到本子）
  async _loadKpOptions() {
    try {
      await C.ready();
      const conds = [];
      if (this.data.bookId && this.data.bookId !== 'all') conds.push({ bookId: this.data.bookId });
      if (this.data.isAllBook && this.data.activeSub) conds.push({ subject: this.data.activeSub });
      const gradeWhere = G.whereClause(this.data.grade);
      if (gradeWhere) conds.push(gradeWhere);
      let q = C.db().collection('wrongs').field({ knowledgePoints: true });
      if (conds.length === 1) q = q.where(conds[0]);
      else if (conds.length > 1) q = q.where(C._().and(conds));
      const rows = await C.getAll(q, 500);
      const kpSet = new Set();
      (rows || []).forEach(x => {
        if (Array.isArray(x.knowledgePoints)) x.knowledgePoints.forEach(kp => kp && kpSet.add(kp));
      });
      this.setData({ kpOptions: Array.from(kpSet).sort() });
    } catch (e) {
      // 离线降级：从本地 _rawList 兜底取知识点
      const kpSet = new Set();
      (this._rawList || []).forEach(x => {
        if (Array.isArray(x.knowledgePoints)) x.knowledgePoints.forEach(kp => kp && kpSet.add(kp));
      });
      this.setData({ kpOptions: Array.from(kpSet).sort() });
    }
  }
});
