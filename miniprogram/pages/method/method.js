// pages/method/method · 专属复习方法
// 基于本人错题的真实分布（学科 / 掌握度 / 遗忘曲线）用规则生成个性化复习建议，
// 不调 AI，零配额成本。数据口径与 analysis 页一致。
const C = require('../../utils/cloud.js');
const G = require('../../utils/grade-state.js');
const { friendly } = require('../../utils/err-msg.js');
const VipCache = require('../../utils/vip-cache.js');

// AI 复习方案本地缓存：点一次留存，下次进页面直接展示，不重复烧配额
const REVIEW_CACHE_KEY = '__review_plan_cache';

// 6 档掌握度，口径对齐 analysis.js
const MASTERY = ['完全不懂', '略懂', '基本懂', '完全懂', '举一反三', '信手拈来'];
const MASTERY_WEAK = ['完全不懂', '略懂'];

// 单条错题推导掌握档：优先用已存的 w.mastery，否则按练习次数推导，
// 并对“练了多次但最近一次仍错”做向下修正（同 analysis 规则）。
function masteryOf(w) {
  const b = w.mastery;
  if (b && MASTERY.indexOf(b) >= 0) return b;
  const p = w.practiced || 0;
  if (p >= 2 && w.lastCorrect === false) return '基本懂';
  if (p === 0) return '完全不懂';
  if (p === 1) return '略懂';
  if (p === 2) return '基本懂';
  if (p === 3) return '完全懂';
  if (p === 4) return '举一反三';
  return '信手拈来';
}

Page({
  data: {
    loading: true,
    empty: false,
    total: 0,
    subtitle: '',
    topSubject: '',   // 跳转用；'其他' 视为无明确学科
    cards: [],

    // —— AI 版（方案 B）：手动点击才调用，避免每次进页面就烧配额 ——
    aiState: 'idle',  // idle / loading / done / error
    aiPlan: null,     // { overview, priorities[], plan[], tips[] }
    aiErr: '',
    aiSavedLabel: '', // 缓存命中时显示"上次生成：MM-DD HH:mm"
    aiStale: false,   // 缓存生成后错题数变化 → 提示可重新生成
    isVip: false      // AI 定制方案是付费(VIP)项目
  },

  onLoad() {
    // AI 定制方案是付费(VIP)项目：本地秒回 VIP 状态 + 后台校准
    const user = VipCache.getVipQuick((fresh) => this.setData({ isVip: !!(fresh && fresh.vip) }));
    this.setData({ isVip: !!(user && user.vip) });
    this._compute();
  },

  async _compute() {
    await C.ready();
    let wrongs = [];
    try {
      wrongs = await C.getAll(C.db().collection('wrongs').orderBy('createdAt', 'desc'), 1000);
    } catch (e) {
      wrongs = wx.getStorageSync('wrongList') || [];
    }
    const grade = G.getGrade();
    wrongs = G.filterList(wrongs, grade);
    const total = wrongs.length;

    if (!total) {
      this.setData({ loading: false, empty: true, total: 0 });
      return;
    }

    // —— 学科分布 ——
    const bySub = {};
    wrongs.forEach(w => { const s = w.subject || '其他'; bySub[s] = (bySub[s] || 0) + 1; });
    const subEntries = Object.entries(bySub).sort((a, b) => b[1] - a[1]);
    const topSub = subEntries[0][0];
    const topCnt = subEntries[0][1];
    const topPct = Math.round(topCnt / total * 100);

    // —— 掌握度低（待巩固）——
    let weak = 0;
    wrongs.forEach(w => { if (MASTERY_WEAK.indexOf(masteryOf(w)) >= 0) weak++; });

    // —— 遗忘曲线：从未复习 + 久未复习 ——
    const now = Date.now();
    const DAY = 86400 * 1000;
    let never = 0;
    let stale = 0;
    wrongs.forEach(w => {
      const p = w.practiced || 0;
      if (p === 0) { never++; return; }
      const last = w.lastPracticeAt ? new Date(w.lastPracticeAt).getTime() : 0;
      if (last && now - last > 7 * DAY) stale++;
    });

    // —— 复习节奏 ——
    const perDay = total <= 20 ? 5 : (total <= 60 ? 10 : 15);
    const days = Math.ceil(total / perDay);

    const cards = [];

    // 卡1：薄弱学科
    cards.push({
      tone: 'green',
      title: subEntries.length >= 2 ? `薄弱学科 · ${topSub}` : `错题集中在${topSub}`,
      desc: subEntries.length >= 2
        ? `${topCnt} 道，占 ${topPct}%，建议优先复习。`
        : `共 ${topCnt} 道，先系统过一遍。`,
      action: 'subject', actionLabel: `去复习${topSub}`
    });

    // 卡2：待巩固（掌握度低）
    if (weak > 0) {
      cards.push({
        tone: 'orange',
        title: '待巩固',
        desc: `${weak} 道仍在「不懂 / 略懂」，本周重点突破。`
      });
    }

    // 卡3：遗忘提醒
    if (never > 0 || stale > 0) {
      const parts = [];
      if (never > 0) parts.push(`${never} 道未复习`);
      if (stale > 0) parts.push(`${stale} 道超 7 天没碰`);
      cards.push({
        tone: 'red',
        title: '易遗忘',
        desc: `${parts.join('、')}，尽快过一遍。`,
        action: never > 0 ? 'forgot' : 'all',
        actionLabel: never > 0 ? '去复习未练习的' : '去复习'
      });
    }

    // 卡4：复习节奏
    cards.push({
      tone: 'blue',
      title: '复习节奏',
      desc: `每天 ${perDay} 道，约 ${days} 天过一轮。`
    });

    const gl = G.shortLabel(grade);
    const subtitle = (gl && gl !== '年级')
      ? `基于「${gl}」的 ${total} 道错题智能生成`
      : `基于你的 ${total} 道错题智能生成`;

    const ai = this._readAiCache(grade, total);
    this.setData({
      loading: false,
      empty: false,
      total,
      subtitle,
      topSubject: topSub === '其他' ? '' : topSub,
      cards,
      ...ai
    });
  },

  // 读 AI 复习方案缓存：年级一致才复用；错题数较缓存时变化则标记 aiStale 提示重新生成
  _readAiCache(grade, total) {
    try {
      const c = wx.getStorageSync(REVIEW_CACHE_KEY);
      if (c && c.plan && c.grade === grade) {
        return {
          aiState: 'done',
          aiPlan: c.plan,
          aiSavedLabel: this._fmtAt(c.at),
          aiStale: typeof c.total === 'number' && c.total !== total
        };
      }
    } catch (_) { /* 读缓存失败回退 idle */ }
    return { aiState: 'idle', aiPlan: null, aiSavedLabel: '', aiStale: false };
  },
  _fmtAt(ts) {
    if (!ts) return '';
    const d = new Date(ts);
    const p = n => String(n).padStart(2, '0');
    return `${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
  },

  goAct(e) {
    const act = e.currentTarget.dataset.act;
    if (act === 'subject') {
      const s = this.data.topSubject;
      wx.navigateTo({ url: s ? '/pages/wrong/wrong?subject=' + encodeURIComponent(s) : '/pages/wrong/wrong' });
    } else if (act === 'forgot') {
      wx.navigateTo({ url: '/pages/wrong/wrong?practice=' + encodeURIComponent('练习0次') });
    } else {
      wx.navigateTo({ url: '/pages/wrong/wrong' });
    }
  },
  goCompose() { wx.navigateTo({ url: '/pages/wrong/wrong?compose=1' }); },
  goAll() { wx.navigateTo({ url: '/pages/wrong/wrong' }); },
  goShoot() { wx.navigateTo({ url: '/pages/shoot/shoot?mode=wrong' }); },

  // —— AI 版（方案 B）：手动点击才调云，避免一进页面就烧配额 ——
  async onGenAI() {
    if (this.data.aiState === 'loading') return;
    // 付费闸门：AI 定制复习方案为 VIP 专属（云端 verifyReviewVip 会再校验一次）
    if (!this.data.isVip) {
      wx.showModal({
        title: 'VIP 专属功能',
        content: 'AI 定制复习方案是 VIP 专属功能，开通后即可生成。上方规则版复习建议仍可免费查看。',
        confirmText: '去开通',
        cancelText: '再看看',
        confirmColor: '#3ec28f',
        success: (r) => { if (r.confirm) wx.navigateTo({ url: '/pages/vip/vip' }); }
      });
      return;
    }
    // 儿童 + 未勾选第三方 AI 授权：前端第一道闸门（云端 verifyConsent 会再检一次）
    const stored = wx.getStorageSync('privacyAgreed') || {};
    if (stored.ageGroup === 'minor' && !stored.aiConsent) {
      wx.showModal({
        title: '需要监护人授权',
        content: '小于 14 岁用户使用 AI 功能需监护人在「我的 - 设置」中开启「第三方 AI 授权」后才能继续。',
        showCancel: false
      });
      return;
    }
    this.setData({ aiState: 'loading', aiErr: '' });
    try {
      const u = wx.getStorageSync('user') || {};
      const g = G.getGrade();
      const userGrade = u.studentGrade || (g && g !== '不限年级' ? g : '');
      const r = await C.call('aiAnalyzeWrong', { op: 'reviewPlan', userGrade });
      if (!r || !r.ok) {
        this.setData({ aiState: 'error', aiErr: friendly(r || 'AI 生成失败') });
        return;
      }
      const plan = {
        overview: r.overview || '',
        priorities: r.priorities || [],
        plan: r.plan || [],
        tips: r.tips || []
      };
      this.setData({ aiState: 'done', aiPlan: plan, aiSavedLabel: this._fmtAt(Date.now()), aiStale: false });
      // 持久化：下次进页面直接展示，不再重复调 AI / 烧配额
      try {
        wx.setStorageSync(REVIEW_CACHE_KEY, { at: Date.now(), grade: G.getGrade(), total: this.data.total, plan });
      } catch (_) { /* 写缓存失败不影响本次展示 */ }
    } catch (e) {
      this.setData({ aiState: 'error', aiErr: friendly(e) });
    }
  }
});
