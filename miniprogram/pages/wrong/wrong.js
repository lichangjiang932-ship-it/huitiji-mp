const app = getApp();
const C = require('../../utils/cloud.js');
const G = require('../../utils/grade-state.js');
const R = require('../../utils/routes.js');
const Perf = require('../../utils/page-perf.js');
const LC = require('../../utils/list-cache.js');
const { SUBJECTS, LIST_CAP } = require('../../utils/constants.js');
const { friendly } = require('../../utils/err-msg.js');
const Mastery = require('../../utils/mastery.js');
const PaperCache = require('../../utils/paper-cache.js');
const Access = require('../../utils/access.js');
const Log = require('../../utils/log.js');

const REFRESH_TTL = 8000;
const LC_SCOPE = 'wrong';
const LC_TTL_MS = 30 * 1000;
const KP_CACHE_KEY = '__kp_options';
const KP_TTL = 5 * 60 * 1000; // 知识点不频繁变，5 分钟缓存
const LIST_FIELDS = {
  _id: true,
  id: true,
  title: true,
  subject: true,
  grade: true,
  gradeBase: true,
  term: true,
  source: true,
  practiced: true,
  lastCorrect: true,
  aiAnswer: true,
  aiExplain: true,
  createdAt: true,
  // ★ 智能教练：列表掌握度圆点 / 知识点内联 / 逾期复习筛选所需
  mastery: true,
  knowledgePoints: true,
  nextReviewAt: true,
  // ★ 智能组卷：按错因/难度精算复习优先级所需
  errorType: true,
  difficulty: true
};

Page({
  data: {
    subjects: [],
    activeSubject: '全部',

    // 年级:全局 (来自 G.getGrade()),其他三个是本页内部状态
    grade: '不限年级',
    source: '全部',
    time: '全部',
    timeOrder: '由近及远',
    practice: '全部',

    // ★ 智能教练：知识点筛选
    knowledgePoint: '',
    kpLabel: '知识点',
    kpOptions: ['全部知识点'],

    // 显示在筛选条上的短文案
    gradeLabel: '年级',
    sourceLabel: '错题来源',
    timeLabel: '收集时间',
    practiceLabel: '练习次数',

    // rawList（过滤前全集，含 aiAnswer/aiExplain 大字段）挂在 this._rawList，不进 data —
    // 否则每次 setData 把最多 500 条带大文本的数组过 IPC，错题多时明显卡。渲染只走窗口化的 list。
    list: [],
    // 虚拟滚动 lite：全集 filtered 仅切前 windowSize 条渲染，下滑加 step
    _filtered: [], // 只读：过滤后的全集（不走 setData）
    windowSize: 30,
    windowStep: 30,
    hasMore: false,
    loading: true,

    // 选择模式
    selectMode: false,
    selected: {},
    selectedCount: 0,

    // K6 快筛: all / retry / done / noai
    quickFilter: 'all',

    // 4 个弹窗 (只显示一个)
    popKey: '',
    // 来源弹窗
    // 「校外辅导」→「自主练习」：教培类敏感词清洗（类目审核风险），纯筛选标签、无历史数据写入此值
    sourceOptions: ['默认错题本','随堂测验','单元测试','期中考试','期末考试','课后练习','自主练习'],
    // 时间弹窗
    timeOptions: ['全部','7天内','15天内','30天内','自定义'],
    timeOrders: ['由近及远','由远及近'],
    // 自定义日期区间
    customStart: '',
    customEnd: '',
    customExpanded: false,
    customLabel: '',
    // 练习次数
    practiceOptions: ['全部','练习0次','练习1次','练习2次','练习2次+'],

    psVisible: false
  },

  onLoad(q) {
    if (q && q.compose === '1') this._autoCompose = true;
    if (q && q.subject) this.setData({ activeSubject: q.subject });
    // 支持外部按「练习次数」预筛跳入（如「专属复习方法」页的"去复习未练习的题"）。
    // 白名单校验，避免 URL 注入非法值打乱筛选。applyFilter 会自动回填 practiceLabel。
    if (q && q.practice && this.data.practiceOptions.indexOf(q.practice) >= 0) {
      this.setData({ practice: q.practice });
    }
    // 复习横幅进入：直接定位逾期待复习（复用 quickFilter，点其他快筛即退出）
    if (q && q.review === 'overdue') this.setData({ quickFilter: 'overdue' });
    // 文档页「全部AI解题」进入：预筛已 AI 解题的题（白名单校验，防 URL 注入非法值）
    if (q && q.filter && ['hasai', 'noai', 'weak', 'retry', 'done', 'overdue'].indexOf(q.filter) >= 0) {
      this.setData({ quickFilter: q.filter });
    }
  },

  async onShow() {
    // 每次进入页面都同步全局年级,保证多页一致
    const grade = G.getGrade();
    const baseSubjects = (app.globalData && app.globalData.subjects) || SUBJECTS;
    this.setData({
      // "全部" tab 永远置首,选中后跳过 subject 过滤,直接看所有错题
      subjects: ['全部', ...baseSubjects],
      grade,
      gradeLabel: G.shortLabel(grade)
    });
    await this.refresh();
    if (this._autoCompose) {
      this._autoCompose = false;
      if (this.data.list.length) this.setData({ selectMode: true });
      else wx.showToast({ title: '还没有错题哦', icon: 'none' });
    }
  },

  async refresh() {
    // M2: 快速切 tab（语文→数学）时旧响应晚到不得覆盖新页。仿 detail.js M1 的 _loadSeq 守护，
    // 每次进入自增序号，所有 await 之后比对；序号落后即丢弃，不 setData。
    const seq = (this._refreshSeq = (this._refreshSeq || 0) + 1);
    const sub = this.data.activeSubject;
    const refreshKey = Perf.makeRefreshKey({ page: 'wrong', subject: sub, grade: this.data.grade });
    if (Perf.shouldSkipRefresh(this._refreshState, refreshKey, Date.now(), REFRESH_TTL)) {
      this.applyFilter();
      return;
    }
    // D2: storage 二级缓存 — 命中先渲染, 后台静默 refresh
    const cached = LC.get(LC_SCOPE, refreshKey);
    if (cached && Array.isArray(cached)) {
      this._rawList = cached; this.applyFilter();
      // 不 return: 继续发网请拼拿最新
    } else {
      this.setData({ loading: true });
    }
    try { await C.ready(); } catch (e) { /* 隐私未同意等：ready() reject 不能变成未处理的 rejection 卡死 loading */ }
    if (seq !== this._refreshSeq) return; // 旧 tab 的 refresh 晚到，丢弃
    const normDate = arr => arr.map(x => {
      const { iso, label } = C.fmtDate(x.createdAt);
      // ★ 列表掌握度圆点：用统一 6 档口径预算颜色（避免 wxml 内联旧 5 档阈值）
      const masteryColor = x.mastery != null ? Mastery.tierOf(x).color : '';
      return { ...x, uid: Perf.stableId(x), createdAt: iso, dateStr: label, masteryColor };
    });
    let list = [];
    const isAll = sub === '全部';
    try {
      const q = isAll
        ? C.db().collection('wrongs')
        : C.db().collection('wrongs').where({ subject: sub });
      const raw = await C.getAll(
        q.orderBy('createdAt','desc').field(LIST_FIELDS),
        LIST_CAP
      );
      if (seq !== this._refreshSeq) return; // 网请晚到，旧 tab 结果丢弃
      list = normDate(raw);
      // 列表上限 500 条（getAll cap）。命中即一次性提示，避免大错题量用户「悄悄丢数据」。
      if (raw.length >= LIST_CAP && !this._capHinted) {
        this._capHinted = true;
        wx.showToast({ title: '错题较多，当前仅展示最近 500 条', icon: 'none', duration: 2600 });
      }
      LC.set(LC_SCOPE, refreshKey, list, LC_TTL_MS); // 写缓存
      // E: 错题列表本地缓存单一来源 = wrongList。云端成功也回写，避免离线降级读到永远的旧数据。
      // 只有「全部」科目时才覆盖（按科目过滤的子集不能当全量缓存）。
      // 2026-09：云端返回的是 LIST_FIELDS 投影（无 bookId/imageFileID/ocrText 等大字段），
      // 直接覆写会把缓存降级成投影版 → 离线计数/详情/打印静默缺数据。按 _id 合并：
      // 投影字段刷新、投影没有的字段保留旧值；云端已不存在的条目（已删/滑出 500 条窗口）移除。
      if (isAll) {
        try {
          const local = wx.getStorageSync('wrongList') || [];
          const byId = new Map(local.map(x => [x._id || x.id, x]));
          const merged = list.map(x => {
            const id = x._id || x.id;
            const old = byId.get(id);
            byId.delete(id);
            return old ? Object.assign({}, old, x) : x;
          });
          wx.setStorageSync('wrongList', merged);
        } catch (e) { Log.warn('[wrong] wrongList 缓存合并失败', e); }
      }
    } catch (e) {
      if (seq !== this._refreshSeq) return; // 旧 tab 的失败兜底也丢弃
      const local = wx.getStorageSync('wrongList') || [];
      list = normDate(isAll ? local : local.filter(x => x.subject === sub));
    }
    if (seq !== this._refreshSeq) return; // 最终落库前再校验一次
    this._refreshState = { key: refreshKey, at: Date.now(), hasData: true };
    this._rawList = list; this.applyFilter();
  },

  applyFilter() {
    let list = [...(this._rawList || [])];
    const { grade, source, time, timeOrder, practice, knowledgePoint } = this.data;

    // 年级:走 grade-state 统一过滤
    list = G.filterList(list, grade);
    // 来源
    if (source === '默认错题本') {
      const defaultSources = new Set(['', '默认错题本', '框选', '跨页']);
      list = list.filter(x => defaultSources.has(x.source || ''));
    } else if (source && source !== '错题来源' && source !== '全部') {
      list = list.filter(x => x.source === source);
    }
    // 时间
    if (time && time !== '收集时间' && time !== '全部') {
      if (time === '自定义' && this.data.customStart && this.data.customEnd) {
        const start = new Date(this.data.customStart).getTime();
        const end = new Date(this.data.customEnd).getTime() + 86400 * 1000; // 含结束当天
        list = list.filter(x => {
          const t = x.createdAt ? new Date(x.createdAt).getTime() : 0;
          return t >= start && t < end;
        });
      } else if (time !== '自定义') {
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
    // 知识点
    if (knowledgePoint && knowledgePoint !== '全部知识点') {
      list = list.filter(x =>
        Array.isArray(x.knowledgePoints) && x.knowledgePoints.includes(knowledgePoint)
      );
    }

    // K6 快筛
    const qf = this.data.quickFilter || 'all';
    if (qf === 'retry') list = list.filter(x => x.lastCorrect === false);
    else if (qf === 'done') list = list.filter(x => x.lastCorrect === true);
    else if (qf === 'noai') list = list.filter(x => !x.aiAnswer && !x.aiExplain);
    else if (qf === 'hasai') list = list.filter(x => !!(x.aiAnswer || x.aiExplain)); // 已 AI 解题（AI 讲题/拍照解题）
    else if (qf === 'weak') list = list.filter(x => Mastery.tierIndexOf(x) <= 1); // 完全不懂 + 略懂
    else if (qf === 'overdue') {
      const now = Date.now();
      list = list.filter(x => x.nextReviewAt && new Date(x.nextReviewAt).getTime() < now);
    }

    // 选择态保留
    const ids = new Set(list.map(x => x._id || x.id));
    const sel = {};
    Object.entries(this.data.selected).forEach(([k, v]) => {
      if (v && ids.has(k)) sel[k] = true;
    });

    let timeLabel;
    if (time === '全部') timeLabel = '收集时间';
    else if (time === '自定义') timeLabel = this.data.customLabel || '自定义';
    else timeLabel = time;

    // === windowing：filtered 全集存实例，list 只取前 windowSize 条渲染 ===
    this._filtered = list;
    const win = this.data.windowSize || 30;
    const sliced = list.slice(0, win);
    const hasMore = list.length > sliced.length;

    this.setData({
      list: sliced,
      hasMore,
      loading: false,
      selected: sel,
      selectedCount: Object.keys(sel).length,
      filteredCount: list.length,
      gradeLabel: G.shortLabel(grade),
      sourceLabel: source === '全部' ? '错题来源' : source,
      timeLabel,
      practiceLabel: practice === '全部' ? '练习次数' : practice
    });
  },

  // 下滑加载下一批
  loadMore() {
    if (!this.data.hasMore) return;
    const cur = this.data.list.length;
    const next = Math.min(cur + (this.data.windowStep || 30), (this._filtered || []).length);
    if (next <= cur) return;
    this.setData({
      list: (this._filtered || []).slice(0, next),
      hasMore: next < (this._filtered || []).length
    });
  },

  // 页面 onReachBottom 变量套 loadMore
  onReachBottom() { this.loadMore(); },

  pickSubject(e) {
    this.setData({ activeSubject: e.currentTarget.dataset.s });
    this.refresh();
  },

  // === 4 种筛选弹窗 ===
  openPop(e) {
    const k = e.currentTarget.dataset.k;
    this.setData({ popKey: k });
    if (k === 'kp') this._loadKpOptions();
  },
  closePop() { this.setData({ popKey: '' }); },

  // 年级弹窗 - 走 grade-picker 组件;选完写入全局,其他页同步
  onGradePick(e) {
    const v = (e.detail && e.detail.value) || '';
    G.setGrade(v);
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
      const today = new Date().toISOString().slice(0, 10);
      const monthAgo = new Date(Date.now() - 30 * 86400 * 1000).toISOString().slice(0, 10);
      this.setData({
        customExpanded: true,
        customStart: this.data.customStart || monthAgo,
        customEnd: this.data.customEnd || today
      });
      return;
    }
    this.setData({ time: v, customExpanded: false, popKey: '' }, () => this.applyFilter());
  },
  onCustomStartChange(e) {
    this.setData({ customStart: e.detail.value });
  },
  onCustomEndChange(e) {
    this.setData({ customEnd: e.detail.value });
  },
  cancelCustomDate() {
    this.setData({ customExpanded: false });
  },
  confirmCustomDate() {
    const { customStart, customEnd } = this.data;
    if (!customStart || !customEnd) {
      wx.showToast({ title: '请选择日期范围', icon: 'none' });
      return;
    }
    if (customEnd < customStart) {
      wx.showToast({ title: '结束日期不能早于开始日期', icon: 'none' });
      return;
    }
    // 显示 MM-DD ~ MM-DD 短格式，节省筛选条空间
    const label = customStart.slice(5) + ' ~ ' + customEnd.slice(5);
    this.setData({
      time: '自定义',
      customLabel: label,
      customExpanded: false,
      popKey: ''
    }, () => this.applyFilter());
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

  // ★ 知识点筛选
  pickKp(e) {
    const v = e.currentTarget.dataset.v || ''
    if (!v || v === '全部知识点') {
      this.setData({ knowledgePoint: '', kpLabel: '知识点', popKey: '' }, () => this.applyFilter())
      return
    }
    this.setData({ knowledgePoint: v, kpLabel: v || '知识点', popKey: '' }, () => this.applyFilter())
  },
  clearKp() {
    this.setData({ knowledgePoint: '', kpLabel: '知识点', popKey: '' }, () => this.applyFilter())
  },
  async _loadKpOptions() {
    const sub = this.data.activeSubject;
    const grade = this.data.grade;

    // 命中缓存（同 subject + grade + TTL 内）直接返回，免重复拉 500 条
    try {
      const cached = wx.getStorageSync(KP_CACHE_KEY);
      if (cached && cached.ts && Date.now() - cached.ts < KP_TTL
          && cached.subject === sub && cached.grade === grade) {
        this.setData({ kpOptions: cached.options });
        return;
      }
    } catch (e) { /* storage 读失败，走云端 */ }

    try {
      await C.ready()
      let q = C.db().collection('wrongs').field({ knowledgePoints: true, subject: true });
      const conds = [];
      if (sub && sub !== '全部') conds.push({ subject: sub });
      const gradeWhere = G.whereClause(grade);
      if (gradeWhere) conds.push(gradeWhere);
      if (conds.length === 1) q = q.where(conds[0]);
      else if (conds.length > 1) q = q.where(C._().and(conds));
      const rows = await C.getAll(q, 500)
      const kpSet = new Set()
      ;(rows || []).forEach(item => {
        if (Array.isArray(item.knowledgePoints)) {
          item.knowledgePoints.forEach(kp => kpSet.add(kp))
        }
      })
      const options = ['全部知识点', ...Array.from(kpSet).sort()]
      this.setData({ kpOptions: options })
      // 写缓存
      try {
        wx.setStorageSync(KP_CACHE_KEY, { ts: Date.now(), subject: sub, grade, options });
      } catch (e) { /* 写缓存失败不影响功能 */ }
    } catch (e) { /* 离线跳过 */ }
  },

  goShoot() { wx.navigateTo({ url: R.shootWrong() }); },

  // K6 快筛
  pickQuick(e) {
    const q = e.currentTarget.dataset.q || 'all';
    this.setData({ quickFilter: q }, () => this.applyFilter());
  },

  // K5 批量删
  batchDelete() {
    const ids = Object.entries(this.data.selected).filter(([, v]) => v).map(([id]) => id);
    if (!ids.length) { wx.showToast({ title: '请先选错题', icon: 'none' }); return; }
    wx.showModal({
      title: `删除 ${ids.length} 道错题？`,
      content: '删除后不能恢复，是否继续？',
      confirmText: '删除',
      confirmColor: '#e3504e',
      success: async (r) => {
        if (!r.confirm) return;
        wx.showLoading({ title: '删除中', mask: true });
        try {
          // callOk：业务失败（限流 / 非本人 / 注销中 / 文件删除失败）必须抛错走失败分支。
          // 原来用 call() 只捕异常，云端返回 {ok:false} 时照样 toast「已删除 N 道」并当场
          // 移出列表 —— 用户下次进页看到题全部复活，以为删除功能坏了。
          await C.callOk('delWrong', { ids });
        } catch (e) {
          Log.warn('[wrong] batchDelete 失败', e);
          wx.hideLoading();
          // 云端没删就别动内存/缓存列表：让用户看到真实状态，避免「本地已删 / 云端仍在」的假象。
          wx.showModal({
            title: '删除失败',
            content: friendly(e) || '云端删除失败，请稍后重试',
            showCancel: false
          });
          return;
        }
        // 删题后知识点集合可能变化，清缓存让下次打开重新拉
        try { wx.removeStorageSync(KP_CACHE_KEY); } catch (e) { Log.warn('[wrong] list 失败', e); }
        wx.hideLoading();
        this._rawList = (this._rawList || []).filter(x => !ids.includes(x._id || x.id));
        this.setData({ selectMode: false, selected: {}, selectedCount: 0 });
        this.applyFilter();
        wx.showToast({ title: `已删除 ${ids.length} 道`, icon: 'none' });
      }
    });
  },

  // 选择模式
  enterSelect() {
    if (!this.data.list.length) { wx.showToast({ title: '还没有错题哦', icon: 'none' }); return; }
    this.setData({ selectMode: true });
  },
  exitSelect() { this.setData({ selectMode: false, selected: {}, selectedCount: 0 }); },

  // 长按错题：进入多选模式并选中当前项。
  // 微信里 longpress 触发后不会再触发 tap（二者互斥），故不会与 toggleItem 的点击进详情冲突。
  onItemLongPress(e) {
    const id = e.currentTarget.dataset.id;
    if (!id) return;
    const sel = { ...this.data.selected };
    sel[id] = true; // 长按恒为选中（不做切换），避免长按已选项反而取消的误操作
    this.setData({
      selectMode: true,
      selected: sel,
      selectedCount: Object.keys(sel).length
    });
    wx.vibrateShort({ type: 'light', fail: () => {} }); // 轻振动反馈，符合长按多选手感
  },

  toggleItem(e) {
    const id = e.currentTarget.dataset.id;
    if (!this.data.selectMode) {
      wx.navigateTo({ url: R.detail(id) });
      return;
    }
    const sel = { ...this.data.selected };
    if (sel[id]) delete sel[id]; else sel[id] = true;
    this.setData({ selected: sel, selectedCount: Object.keys(sel).length });
  },
  toggleAll() {
    const full = this._filtered || [];
    const allChecked = full.length > 0 && this.data.selectedCount === full.length;
    if (allChecked) {
      this.setData({ selected: {}, selectedCount: 0 });
    } else {
      const sel = {};
      full.forEach(x => { sel[x._id || x.id] = true; });
      this.setData({ selected: sel, selectedCount: full.length });
    }
  },

  // ★ 智能组卷：免去手动勾选，按「最该复习」或「随机」自动选题，再走原组卷流程
  smartCompose() {
    // 全功能 VIP 门禁：组卷属功能操作（云端 composeAndSave 有硬闸，这里提前拦体验更好）
    if (!Access.ensureAccess()) return;
    // audit4 P1-1: 如果当前已经在选择态且有勾选，先确认再覆盖。
    // 历史教训：原实现无论 selectMode/selectedCount 直接 setData({selected: new}) 全覆盖，
    // 当前 UI 只在 wx:else 露按钮所以不可能触发，但未来若把按钮搬到选择态下
    // （或新增 compose=1 URL 入口预先进选择态），会静默吞掉用户已勾的题。
    // 现在按钮在哪都安全。
    if (this.data.selectMode && this.data.selectedCount > 0) {
      wx.showModal({
        title: '已有勾选',
        content: `你已经选了 ${this.data.selectedCount} 道。智能组卷会清空当前选择，继续吗？`,
        confirmText: '继续',
        success: (mr) => { if (mr.confirm) this._doSmartCompose(); }
      });
      return;
    }
    this._doSmartCompose();
  },
  _doSmartCompose() {
    const pool = (this._filtered && this._filtered.length)
      ? this._filtered
      : G.filterList(this._rawList || [], this.data.grade);
    if (!pool.length) { wx.showToast({ title: '还没有错题哦', icon: 'none' }); return; }
    // 第一步：选策略（优先级 / 随机）
    wx.showActionSheet({
      itemList: ['按复习优先级选', '随机抽取'],
      success: (r1) => {
        const byPriority = r1.tapIndex === 0;
        // 第二步：选数量——固定档（10/20/30）只列小于错题总数的，末尾加「全部」
        const fixed = [10, 20, 30].filter(s => s < pool.length);
        // 错题不足 10 道：没有可选档位，直接全部，跳过多余的单项弹窗
        if (!fixed.length) { this._applySmartPick(pool, pool.length, byPriority); return; }
        const sizes = [...fixed, pool.length];
        wx.showActionSheet({
          itemList: sizes.map(s => s === pool.length ? `全部 ${s} 题` : `${s} 题`),
          success: (r2) => this._applySmartPick(pool, sizes[r2.tapIndex], byPriority)
        });
      }
    });
  },
  // 智能/随机选题后进入选择态 + 弹组卷设置（两级 actionSheet 与「不足10道直接全部」共用）
  _applySmartPick(pool, n, byPriority) {
    const picks = byPriority ? this._pickByPriority(pool, n) : this._pickRandom(pool, n);
    if (!picks.length) return;
    const selected = {};
    picks.forEach(x => { selected[x._id || x.id] = true; });
    this.setData({ selectMode: true, selected, selectedCount: picks.length }, () => {
      this.setData({ psVisible: true });
    });
    wx.showToast({ title: `已${byPriority ? '智能' : '随机'}选 ${picks.length} 道`, icon: 'none' });
  },
  // 复习优先级 = 熟练度越低越优先 + 逾期越久越紧急（calculateMastery 已含错因/难度/逾期）
  _pickByPriority(list, n) {
    const now = Date.now();
    return list.map(x => {
      const score = Mastery.calculateMastery(x);
      const overdueDays = x.nextReviewAt
        ? Math.max(0, Math.floor((now - new Date(x.nextReviewAt).getTime()) / 86400000))
        : 0;
      const priority = (100 - score) + Math.min(overdueDays, 30) * 2;
      return { x, priority };
    }).sort((a, b) => b.priority - a.priority).slice(0, n).map(s => s.x);
  },
  // 随机抽题（Fisher–Yates 洗牌，不改原数组）
  _pickRandom(list, n) {
    const arr = list.slice();
    for (let i = arr.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [arr[i], arr[j]] = [arr[j], arr[i]];
    }
    return arr.slice(0, n);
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
    const ids = Object.entries(this.data.selected).filter(([, v]) => v).map(([id]) => id);
    // 选了「带答案」但部分题还没做过「AI 讲题」(无答案) → 先指引，别让用户拿到一份缺答案的卷子才发现。
    // 题图(去手写图)由组卷按设置直接贴，不依赖 AI 讲题；这里只针对「答案」缺失给提示。
    if (settings && settings.withAnswer) {
      const byId = {};
      (this._rawList || []).forEach(w => { byId[w._id || w.id] = w; });
      const noAns = ids.filter(id => {
        const w = byId[id];
        return !(w && ((w.aiAnswer && String(w.aiAnswer).trim()) || (w.answer && String(w.answer).trim())));
      });
      if (noAns.length) {
        const r = await new Promise(res => wx.showModal({
          title: '部分题还没答案',
          content: `选中的 ${ids.length} 道里有 ${noAns.length} 道还没做过「AI 讲题」，卷子里不会有它们的答案（题目图照常显示）。\n可先去逐题点「AI 讲题」，或继续组卷（这些题先不带答案）。`,
          confirmText: '继续组卷',
          cancelText: '先去讲题',
          success: res,
          fail: () => res({ confirm: false })
        }));
        if (!r.confirm) {
          // 指引：跳到第一道没答案的题详情页，用户在那点「AI 讲题」即可补答案
          this.setData({ psVisible: false });
          wx.navigateTo({ url: R.detail(noAns[0]) });
          return;
        }
      }
    }
    wx.showLoading({ title: '生成中...' });
    let paperId = '';
    try {
      const r = await C.call('composeAndSave', { wrongIds: ids, settings });
      // 契约：composeAndSave 失败返 { ok:false, code }。不识别 r.ok 会把
      // 超限/限频/账号注销等业务拒绝带着 paperId=undefined 推进 print 页 → 永久白屏。
      if (!r || !r.ok || !r.paperId) {
        wx.hideLoading();
        wx.showToast({ title: friendly(r && r.code), icon: 'none' });
        this.setData({ psVisible: false });
        return;
      }
      paperId = r.paperId;
      PaperCache.merge([{
        _id: paperId,
        wrongIds: ids,
        count: ids.length,
        settings,
        createdAt: new Date().toISOString()
      }]);
    } catch (err) {
      // audit4 P0-1: catch 分支不再造本地伪 paperId（"p"+Date.now()）塞 print 页。
      // 历史教训：网络瞬断/SDK 抛错/4xx 时构造的 'p173…' 在云端 papers 表不存在，
      // 用户点"导出 PDF" → generatePaper(paperId) not_found，永久失败；
      // 而 print 页 papers.doc().get() 失败后 fallback 到 paperList 又能找到本地壳，
      // 让用户以为组卷成功了——和本次"避免白屏/无法导出"目标自相矛盾。
      // 正确做法：和上面 happy-path 失败相同的兜底（toast + 关 sheet + return）。
      wx.hideLoading();
      wx.showToast({ title: friendly(err && err.errMsg || err), icon: 'none' });
      this.setData({ psVisible: false });
      return;
    }
    wx.hideLoading();
    this.setData({ psVisible: false, selectMode: false, selected: {}, selectedCount: 0 });
    wx.navigateTo({
      url: '/packageTool/print/print?count=' + ids.length + '&paperId=' + paperId + '&copies=' + (settings.copies || 1)
    });
  }
});
