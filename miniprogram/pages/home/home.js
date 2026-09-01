const app = getApp();
const C = require('../../utils/cloud.js');
const { friendly } = require('../../utils/err-msg.js');
const G = require('../../utils/grade-state.js');
const VipCache = require('../../utils/vip-cache.js');
const FLAGS = require('../../utils/feature-flags.js');
const BRAND = require('../../utils/brand.js');
const CONTACT = require('../../utils/contact.js');
const _rs = require('../../utils/review-scheduler.js');
const { getReviewQueue } = _rs;
const Streak = require('../../utils/streak.js');
const { prettyBookName } = require('../../utils/book-name.js');
const R = require('../../utils/routes.js');
const PaperCache = require('../../utils/paper-cache.js');
const { defaultCoverId } = require('../../utils/cloud-assets.js');
const Access = require('../../utils/access.js');
const Log = require('../../utils/log.js');

// 错题本默认封面：每本优先用自己选的 coverImage，没设过的本子（及虚拟「全科错题本」）回退这张默认图。
// 用户可在「新建错题本」/「更换封面」里改成别的，自选的会覆盖默认。
// 单源 cloud-assets（换云环境只改那里）；PRESET_BUCKET 空时为 '' → 回退 CSS 封面。
const DEFAULT_BOOK_COVER = defaultCoverId();

// P1-7: 首页云端数据 TTL。onShow 高频触发（前台切换/子页返回），30s 内不重发云端查询。
const HOME_SYNC_TTL_MS = 30 * 1000;

Page({
  data: {
    user: {},
    wrongCount: 0,
    books: [],
    booksLoaded: false, // U4: 首次拉完后才允许骨架消失
    flags: FLAGS,        // U11+U12: 功能未上线灯态
    drawerVisible: false,
    privacyVisible: false,
    papers: [],
    unreadCount: 0,
    hintDismissed: false, // K10
    // ★ 智能教练：复习提醒
    reviewOverdue: 0,
    reviewUpcoming: 0,
    reviewMsg: '',
    reviewBannerDismissed: false, // 用户点 × 收起复习横幅（按天记：当天收起，次日自动恢复）
    // ★ 学习激励
    streak: { currentStreak: 0, longestStreak: 0, totalPractice: 0 },
    // ★ 离线提示：核心数据云端拉取失败时置 true，提示用户当前为本地缓存
    offline: false,
    accessBanner: '',     // '' | 'trial' | 'expired'（试用/会员横幅）
    accessDaysLeft: 0,
  },
  onLoad() {
    // K10 / P4-3 D7: 读本地老状态作为快反馈，云端 users.hintDismissed 在 onShow 里看齐
    this.setData({ hintDismissed: !!wx.getStorageSync('homeHintDismissed') });
    if (!wx.getStorageSync('onboardingDone')) {
      wx.reLaunch({ url: '/pages/onboarding/onboarding' });
      return;
    }
    const ag = wx.getStorageSync('privacyAgreed');
    // P0-3: 按版本号重弹 —— 老用户存储的 policyVersion < CONTACT.POLICY_VERSION 则重弹
    const storedVersion = ag && (ag.policyVersion || ag.v) || 0;
    if (!ag || !ag.v || storedVersion < CONTACT.POLICY_VERSION) {
      this.setData({ privacyVisible: true });
    }
  },
  onUnload() { this._unloaded = true; },
  async onPrivacyAgreed() {
    this.setData({ privacyVisible: false });
    // 隐私同意后才放开云端会话与数据拉取（C: 隐私同意作为真闸门）
    const app2 = getApp();
    if (app2.enableCloudAfterPrivacy) {
      await app2.enableCloudAfterPrivacy().catch(() => false);
    }
    // 年龄与 AI 同意是遗留字段，不再伪造；只同步用户真实确认过的协议版本。
    C.call('setProfile', {
      policyVersion: CONTACT.POLICY_VERSION
    }).catch(() => {/* 失败不阻断主流程 */});
    // 同意后重新加载首页云端数据
    this.onShow();
  },
  // C: 当前是否已同意当前版本隐私协议
  _privacyAgreed() {
    const ag = wx.getStorageSync('privacyAgreed');
    const storedVersion = ag && (ag.policyVersion || ag.v) || 0;
    return !!(ag && ag.v && storedVersion >= CONTACT.POLICY_VERSION);
  },
  // H14: 把 onShow 的同步态（打卡 / 用户 / 未读）合并成单个 setData payload，
  // 避免一次 onShow 连发多次 setData 打满 IPC。
  _prepareOnShowState() {
    const payload = {};
    // ★ 每日打卡（容错）
    try {
      payload.streak = Streak.dailyCheckin();
    } catch (e) { /* 打卡失败不阻断首页 */ }
    const msgs = wx.getStorageSync('messages') || [];
    payload.unreadCount = msgs.filter(m => !m.read).length;
    // F4/F5: VipCache 带 5min TTL，立即返回本地，后台 sync 后二次 setData（异步回调独立）
    payload.user = VipCache.getVipQuick((freshUser) => {
      if (!this._unloaded) this.setData({ user: freshUser });
    });
    // ★ 试用/会员横幅（2026-06-12 商业模式：全功能 VIP + 新用户 3 天试用）
    try {
      const a = Access.getAccess((fresh) => {
        if (!this._unloaded) this.setData(this._accessBannerState(fresh));
      });
      Object.assign(payload, this._accessBannerState(a));
    } catch (e) { /* 访问态失败不阻断首页 */ }
    return payload;
  },

  // 横幅三态：vip → 不显示；试用中 → 倒计时；试用结束 → 开通引导
  _accessBannerState(a) {
    if (!a || a.vip) return { accessBanner: '', accessDaysLeft: 0 };
    if (a.trialActive) return { accessBanner: 'trial', accessDaysLeft: Access.trialDaysLeft(a) };
    if (a.allowed === false) return { accessBanner: 'expired', accessDaysLeft: 0 };
    return { accessBanner: '', accessDaysLeft: 0 };
  },

  async onShow(force) {
    // C: 隐私同意作为真闸门——未同意当前协议前不打卡、不拉 VIP、不发起任何云端请求。
    if (!this._privacyAgreed()) return;
    // M3: 首次 onShow 与手动重试同源 _syncing 锁——
    // 历史教训：弱网下生命周期 onShow 与 retrySync 并发跑，放大请求量、offline 横幅闪烁。
    if (this._syncing) return;
    this._syncing = true;
    try {
      // H14: 同步态合并为单次 setData
      this.setData(this._prepareOnShowState());
      // P1-7（2026-09）：30s TTL——前后台切换/子页返回触发的 onShow 直接复用上次云端结果，
      // 不再每次重发全套查询（books 全量分页 + wrongs 全量分页 + papers + count ≈ 30+ 次）。
      // 与 wrong.js LC_TTL_MS=30s 同口径；下拉「重新同步」传 force=true 强制刷新。
      if (!force && this._lastSyncAt && Date.now() - this._lastSyncAt < HOME_SYNC_TTL_MS) return;
      await C.ready();
      // P4-3/D7: 从云端拉 hintDismissed；老用户 localStorage 有但云端没 → 迁移上云一次
      this._syncHintDismissed().catch(() => {});
      const grade = G.getGrade();
      const where = G.whereClause(grade);
      // H14: 4 个异步加载并行，回调汇总为单次 setData（异步态与同步态分离）
      const results = await Promise.all([
        this._loadCloudUnread(),
        this._loadBooks(grade, where),
        this._loadPapers(grade, where),
        this._loadReviewStats(where),
      ]);
      // 核心数据（books）在线成功才计时 TTL；离线降级时下次 onShow 立即重试
      if (results[1] && results[1].offline === false) this._lastSyncAt = Date.now();
      const merged = Object.assign({}, ...results.filter(Boolean));
      if (Object.keys(merged).length) this.setData(merged);
      // ★ 订阅消息：必须在 reviewOverdue 落盘后调用（依赖当次值，否则首次进 home 永不弹）
      this._maybeAskSubscribe();
    } finally {
      this._syncing = false;
    }
  },

  // ★ 离线横幅「重新同步」：重跑 onShow 重新拉云端数据
  // audit4 P2-3 + M3: 防抖锁统一收口到 onShow，本入口仅给即时反馈再委托 onShow。
  async retrySync() {
    wx.showToast({ title: '正在重新同步', icon: 'loading', duration: 800 });
    await this.onShow(true);
  },

  async _loadReviewStats(where) {
    try {
      let q = C.db().collection('wrongs')
      if (where) q = q.where(where)
      // 待复习数必须基于全部错题统计。小程序端单次 .get() 只返回 20 条，
      // 旧写法 .limit(500).get() 会被平台悄悄截断到 20 → 对错题多的用户"待复习"严重低估。
      // 故走 getAll 分页拉全；只取复习判定所需字段，单页 payload 极小，命中实际条数即提前结束。
      const wrongs = await C.getAll(
        q.orderBy('createdAt', 'desc').field({
          _id: true, nextReviewAt: true, mastery: true, practiced: true
        }),
        500
      )
      const { overdue, upcoming } = getReviewQueue(wrongs)
      const reviewOverdue = overdue.length
      const reviewUpcoming = upcoming.length
      const reviewMsg = reviewOverdue > 0
        ? `${reviewOverdue} 道错题待复习`
        : reviewUpcoming > 0
          ? `${reviewUpcoming} 道明日需复习`
          : '暂无待复习错题'
      // 横幅关闭态：按「天」记 —— 当天点过 × 就收起，次日自动再出现。
      // （旧的"按数量压制"会在清空后再积累时仍长期不提醒，对学习提醒太弱，故改每日恢复。）
      const reviewBannerDismissed = wx.getStorageSync('reviewBannerDismissDate') === this._todayKey()
      // H14: 返回异步态由 onShow 汇总 setData；_maybeAskSubscribe 在汇总落盘后调用
      return { reviewOverdue, reviewUpcoming, reviewMsg, reviewBannerDismissed }
    } catch (e) { /* 离线跳过：显式重置避免残留旧值 */ }
    return { reviewOverdue: 0, reviewUpcoming: 0, reviewMsg: '' }
  },

  // 复习横幅「×」：仅收起当天；次日 onShow 时 dismissDate≠今天 → 自动再出现，避免长期压制提醒。
  dismissReviewBanner() {
    wx.setStorageSync('reviewBannerDismissDate', this._todayKey())
    this.setData({ reviewBannerDismissed: true })
  },
  _todayKey() {
    const d = new Date()
    const mm = String(d.getMonth() + 1).padStart(2, '0')
    const dd = String(d.getDate()).padStart(2, '0')
    return d.getFullYear() + '-' + mm + '-' + dd
  },

  async _loadCloudUnread() {
    try {
      const r = await C.db().collection('messages').where({ read: false }).count();
      const cloudUnread = (r && r.total) || 0;
      if (cloudUnread !== this.data.unreadCount) return { unreadCount: cloudUnread };
    } catch (e) { /* 离线维持本地数 */ }
    return {};
  },

  async _loadBooks(grade, where) {
    let books = [];
    let wrongCount = 0;
    let offline = this.data.offline;
    try {
      let bookQuery = C.db().collection('books');
      let wrongQuery = C.db().collection('wrongs');
      if (where) {
        bookQuery = bookQuery.where(where);
        wrongQuery = wrongQuery.where(where);
      }
      // 优先按 sort 升序, 同 sort 按 createdAt 降序
      const [bData, cnt] = await Promise.all([
        C.getAll(
          bookQuery.orderBy('sort','asc').orderBy('createdAt','desc'),
          200
        ),
        wrongQuery.count()
      ]);
      books = bData || [];
      wrongCount = cnt.total || 0;
      offline = false; // 恢复在线
      // E: 云端成功后回写本地 books 缓存（离线降级读的就是它），避免缓存永远是旧的。
      try { wx.setStorageSync('books', books); } catch (e) { Log.warn('[home] _loadBooks 失败', e); }
    } catch (e) {
      books = wx.getStorageSync('books') || [];
      books.sort((a,b) => (a.sort||0) - (b.sort||0));
      const wrongs = G.filterList(wx.getStorageSync('wrongList') || [], grade);
      books = G.filterList(books, grade);
      wrongCount = wrongs.length;
      offline = true; // 核心数据走本地降级 → 提示离线
    }
    // 给每本算上实际题数 (本地 fallback 用 wrongList)
    try {
      books = await this._withCount(books);
    } catch (_) { /* 降级：保留原始 count */ }
    // 给每本预计算"默认学科": subjects[0] 优先, 否则从书名里匹配学科关键字
    const ALL_SUBJECTS = (app.globalData && app.globalData.subjects) || ['语文','数学','英语','物理','化学','生物','政治','历史','地理','信息技术','其他'];
    // 学科 → 单字水印; 没有学科时按 cover 主题给字
    const SUBJECT_CHAR = {
      '语文': '语', '数学': '数', '英语': 'A', '物理': '物', '化学': '化',
      '生物': '生', '政治': '政', '历史': '史', '地理': '地', '信息技术': '信', '其他': '题'
    };
    const COVER_CHAR_DEFAULT = {
      beige: '题', green: '学', pink: '记', blue: '思',
      sky: '知', sunset: '悟', lavender: '智', graphite: '练', grid: '笔'
    };
    // 老 cover 名 (beige/green/pink/blue/sky/sunset/lavender/graphite/grid) 迁移到新 8 套
    const COVER_MIGRATE = {
      beige: 'cream', green: 'mint', pink: 'kraft', blue: 'sky',
      sky: 'pill', sunset: 'kraft', lavender: 'ocean',
      graphite: 'leaf', grid: 'paper'
    };
    books = books.map(b => {
      let firstSubject = (Array.isArray(b.subjects) && b.subjects[0]) || '';
      if (!firstSubject && b.name) {
        firstSubject = ALL_SUBJECTS.find(s => b.name.indexOf(s) >= 0) || '';
      }
      const coverChar = SUBJECT_CHAR[firstSubject] || COVER_CHAR_DEFAULT[b.cover || 'beige'] || '题';
      const cover = COVER_MIGRATE[b.cover] || b.cover || 'cream';
      // 错题本默认封面：本子自己设过 coverImage 就用自己的，没设过回退默认图（放 ...b 之后，|| 兜底空值）
      return { ...b, firstSubject, coverChar, cover, coverImage: b.coverImage || DEFAULT_BOOK_COVER, displayName: prettyBookName(b.name) };
    });
    // "全科错题本" 永远是第一张 (虚拟本); 虚拟本无自有封面，用默认封面 DEFAULT_BOOK_COVER，
    // 未配置 PRESET_BUCKET 时为 '' → 走 CSS cream 封面
    const allBook = {
      _id: 'all',
      name: '全科错题本',
      cover: 'cream',
      coverImage: DEFAULT_BOOK_COVER,
      count: wrongCount,
      virtual: true,
      coverChar: '全'
    };
    const allList = [allBook, ...books];
    // 批量把所有 coverImage cloud:// 一次性签成 https tempURL (含虚拟本)
    try {
      await this._signBookCoverImages(allList);
    } catch (_) { /* 降级：封面签名失败不阻塞首页渲染 */ }
    // H14: 返回异步态由 onShow 汇总 setData；offline 随云端成功/降级切换
    return Object.assign(
      { books: allList, wrongCount, booksLoaded: true },
      offline ? { offline: true } : { offline: false }
    );
  },

  async _signBookCoverImages(books) {
    const fileIDs = [...new Set(books.map(b => b.coverImage).filter(Boolean))];
    if (!fileIDs.length) return;
    try {
      const r = await new Promise((res, rej) => {
        wx.cloud.getTempFileURL({ fileList: fileIDs, success: res, fail: rej });
      });
      const okMap = {};
      const failed = new Set();
      (r.fileList || []).forEach(it => {
        if (it && it.fileID && it.tempFileURL) okMap[it.fileID] = it.tempFileURL;
        else if (it && it.fileID) failed.add(it.fileID);
      });
      books.forEach(b => {
        if (!b.coverImage) return;
        if (okMap[b.coverImage]) b.coverImage = okMap[b.coverImage];
        else if (failed.has(b.coverImage)) b.coverImage = '';  // 签失败清空, CSS 兜底, 避免 cloud:// 撞 500
      });
    } catch (e) {
      // 整体失败也清空, 全部 fall back 到 CSS
      books.forEach(b => { if (b.coverImage) b.coverImage = ''; });
    }
  },

  async _loadPapers(grade, where) {
    try {
      let pq = C.db().collection('papers');
      const paperWhere = G.wherePapersClause ? G.wherePapersClause(grade) : where;
      if (paperWhere) pq = pq.where(paperWhere);
      const p = await pq.orderBy('createdAt','desc').limit(5).get();
      PaperCache.merge(p.data || []);  // 成功路径同步镜像
      return { papers: this._decoratePapers(p.data) };
    } catch (e) {
      const list = G.filterList(PaperCache.get(), grade).slice(0, 5);
      return { papers: this._decoratePapers(list) };
    }
  },

  async _withCount(books) {
    if (!books.length) return books;
    // 云端: book.count 由 bookOps syncCount 维护 (含 _openid 表示是云端记录)
    // 本地: 用 wrongList 现算
    const wrongs = wx.getStorageSync('wrongList') || [];
    const isCloud = books.length > 0 && books.every(b => b._openid !== undefined);
    if (isCloud) return books;
    return books.map(b => ({
      ...b,
      count: b.count != null ? b.count : wrongs.filter(w => w.bookId === b._id).length
    }));
  },
  _decoratePapers(list) {
    return (list || []).map(it => {
      const id = String(it._id || it.id || '');
      const displayTitle = it.title || ('练习卷 #' + id.slice(-4));
      let dateLabel = '';
      if (it.createdAt) {
        const d = new Date(it.createdAt);
        if (!isNaN(d)) {
          dateLabel = `${d.getFullYear()}.${String(d.getMonth()+1).padStart(2,'0')}.${String(d.getDate()).padStart(2,'0')}`;
        }
      }
      return Object.assign({}, it, { displayTitle, dateLabel });
    });
  },
  openPaper(e) {
    const id = e.currentTarget.dataset.id;
    wx.navigateTo({ url: R.printPaper(id) });
  },
  longpressPaper(e) {
    const { id, title } = e.currentTarget.dataset || {};
    if (!id) return;
    wx.showActionSheet({
      itemList: ['删除该组卷'],
      success: (r) => {
        if (r.tapIndex === 0) this._delPaper(id, title);
      }
    });
  },
  _delPaper(id, title) {
    wx.showModal({
      title: '删除组卷',
      content: `确定删除「${title || '这份试卷'}」吗？\n会同步清掉云端 PDF 文件，本动作不可恢复。`,
      confirmColor: '#e3504e',
      success: async (r) => {
        if (!r.confirm) return;
        try {
          const rsp = await C.call('delPaper', { id });
          if (!rsp || !rsp.ok) throw new Error((rsp && rsp.msg) || '删除失败');
          PaperCache.remove(id);  // 保持镜像同步
          wx.showToast({ title: '已删除' });
          this._scheduleRefresh();
        } catch (e) {
          wx.showToast({ title: friendly(e) || '暂时删不掉，稍后再试', icon: 'none' });
        }
      }
    });
  },
  goShoot(e) {
    if (!Access.ensureLoggedIn()) return; // 未登录先提醒登录，别直接进功能页报错/退出
    const mode = e.currentTarget.dataset.mode || 'wrong';
    wx.navigateTo({ url: R.shoot(mode) });
  },
  _scheduleRefresh() {
    if (this._refreshing) return;
    this._refreshing = true;
    clearTimeout(this._refreshTimer);
    this._refreshTimer = setTimeout(() => {
      this._refreshing = false;
      this.onShow();
    }, 800);
  },
  goWrong(e) {
    if (!Access.ensureLoggedIn()) return;
    const ds = (e && e.currentTarget && e.currentTarget.dataset) || {};
    const { id, name, subject } = ds;
    if (id && id !== 'all') {
      wx.navigateTo({ url: R.book(id, { name, subject }) });
      return;
    }
    wx.navigateTo({ url: R.wrongAll() });
  },

  // 长按 book 卡片: 出菜单
  longpressBook(e) {
    const { id, name, virtual } = e.currentTarget.dataset;
    if (virtual) {
      wx.showToast({ title: '全科错题本不可编辑', icon: 'none' });
      return;
    }
    if (!id) return;
    wx.showActionSheet({
      itemList: ['重命名', '更换封面', '删除错题本'],
      success: (r) => {
        if (r.tapIndex === 0) this._renameBook(id, name);
        else if (r.tapIndex === 1) wx.navigateTo({ url: R.changeCover(id, name || '') });
        else if (r.tapIndex === 2) this._delBook(id, name);
      }
    });
  },
  _renameBook(id, oldName) {
    wx.showModal({
      title: '重命名错题本',
      editable: true, placeholderText: '输入新名称',
      content: oldName || '',
      success: async (r) => {
        if (!r.confirm || !r.content || !r.content.trim()) return;
        try {
          await C.call('bookOps', { op: 'rename', id, name: r.content.trim() });
          wx.showToast({ title: '已重命名' });
          this._scheduleRefresh();
        } catch (e) {
          wx.showToast({ title: friendly(e) || '暂时保不上，稍后再试', icon: 'none' });
        }
      }
    });
  },
  _delBook(id, name) {
    wx.showModal({
      title: '删除错题本',
      content: `确定删除「${name||'该错题本'}」吗？\n本内错题不会删除, 会归入「全科错题本」。`,
      confirmColor: '#e3504e',
      success: async (r) => {
        if (!r.confirm) return;
        try {
          const result = await C.call('bookOps', { op: 'del', id });
          if (!result || result.ok !== true) {
            const error = new Error((result && result.msg) || 'book_delete_failed');
            error.code = result && result.code;
            throw error;
          }
          wx.showToast({ title: '已删除' });
          this._scheduleRefresh();
        } catch (e) {
          wx.showToast({ title: friendly(e) || '暂时删不掉，稍后再试', icon: 'none' });
        }
      }
    });
  },
  goVip() {
    const u = wx.getStorageSync('user') || {};
    if (u.vip) { wx.navigateTo({ url: R.vipPrivilege() }); return; }
    wx.navigateTo({ url: R.vip() });
  },
  goNewBook() { if (!Access.ensureLoggedIn()) return; wx.navigateTo({ url: R.newbook() }); },
  goCompose() { if (!Access.ensureLoggedIn()) return; wx.navigateTo({ url: R.wrongCompose() }); },
  // 「错题匠能做什么」→ 合并到使用教程页（原 hint 静态介绍页已下线，避免与 tutorial 重复）
  goHint() { wx.navigateTo({ url: R.tutorial() }); },
  // K10
  dismissHint() {
    wx.setStorageSync('homeHintDismissed', true);
    this.setData({ hintDismissed: true });
    // P4-3/D7: 同步到云端，跨设备不重复看到
    C.call('setProfile', { hintDismissed: true }).catch(() => {/* 不阻断 UI */});
  },
  // P4-3/D7: 从云端安全资料投影拉 hintDismissed，并做老用户迁移
  async _syncHintDismissed() {
    try {
      const r = await C.call('setProfile', { op: 'get' });
      const cloudVal = r && r.ok && r.profile && r.profile.hintDismissed;
      const localVal = !!wx.getStorageSync('homeHintDismissed');
      if (typeof cloudVal === 'boolean') {
        // 云端为准
        if (cloudVal !== this.data.hintDismissed) this.setData({ hintDismissed: cloudVal });
        if (cloudVal !== localVal) wx.setStorageSync('homeHintDismissed', cloudVal);
      } else if (localVal) {
        // 云端没记录但本地已关 → 迁移上云
        C.call('setProfile', { hintDismissed: true }).catch(() => {});
      }
    } catch (_) { /* 离线忍 */ }
  },
  goScan() {
    if (!FLAGS.scanCorrect) {
      // P4-2/D3: 灰态卡已以「开发中」角标提示，点击只 toast 一次，不再弹全屏弹窗
      wx.showToast({ title: BRAND.FEAT_SOON_TITLE + '，' + BRAND.FEAT_SOON_TEXT, icon: 'none', duration: 2500 });
      return;
    }
    if (!Access.ensureLoggedIn()) return;
    wx.navigateTo({ url: R.scan() });
  },
  goExtract() {
    if (!FLAGS.extract) {
      wx.showToast({ title: BRAND.FEAT_SOON_TITLE + '，' + BRAND.FEAT_SOON_TEXT, icon: 'none', duration: 2500 });
      return;
    }
    if (!Access.ensureLoggedIn()) return;
    wx.navigateTo({ url: R.shootExtract() });
  },
  // 向后兼容：老分享链路可能调 goErase，转发到 goExtract
  goErase() { this.goExtract(); },
  goAllWrong() {
    if (!Access.ensureLoggedIn()) return;
    // 复习横幅 → 错题列表并直接定位「待复习（逾期）」
    wx.navigateTo({ url: R.wrongReviewOverdue() })
  },

  // ★ 订阅消息：提醒用户开启复习提醒
  _maybeAskSubscribe() {
    // 模板 ID 已配置化到 utils/feature-flags.js（REVIEW_REMIND_TMPL_IDS，含申请指引）。
    // 未配置时**不在这里弹窗**（主动弹「未开放」很打扰），而是由设置页的复习提醒项
    // 显式展示「提醒功能未开放」灰态说明，用户主动去点才有反馈。
    const TMPL_IDS = FLAGS.REVIEW_REMIND_TMPL_IDS
    if (!FLAGS.reviewRemindEnabled()) return
    if (!this.data.reviewOverdue || this.data.reviewOverdue === 0) return
    const asked = wx.getStorageSync('subscribeAsked')
    if (asked && Date.now() - asked < 7 * 86400000) return
    wx.showModal({
      title: '开启复习提醒',
      content: `你有 ${this.data.reviewOverdue} 道错题待复习。开启微信提醒，系统会在错题需要复习时通知你。`,
      confirmText: '去开启',
      cancelText: '暂不',
      success: (res) => {
        wx.setStorageSync('subscribeAsked', Date.now())
        if (res.confirm) {
          wx.requestSubscribeMessage({
            tmplIds: TMPL_IDS,
            success: () => wx.showToast({ title: '已开启提醒', icon: 'success' }),
            fail: () => {}
          })
        }
      }
    })
  },
  goSearch() { if (!Access.ensureLoggedIn()) return; wx.navigateTo({ url: R.search() }); },
  goMessages() { wx.navigateTo({ url: R.messages() }); },
  openDrawer() { this.setData({ drawerVisible: true }); },
  closeDrawer() { this.setData({ drawerVisible: false }); },
  onShareAppMessage() {
    return { title: '我在用错题匠整理错题', path: '/pages/home/home' };
  },
  onShareTimeline() {
    return { title: '错题匠 · 拍照即入错题本，自动组卷打印' };
  },
});
