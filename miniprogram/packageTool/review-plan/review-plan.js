// packageTool/review-plan/review-plan
// 独立的「AI 定制复习计划」展示页。
// - 入口由 method 页跳入，所有 VIP/儿童授权闸门在此本页完成（method 页只做"已生成"提示）
// - 缓存读写 key 与 method 页一致：__review_plan_cache（按年级 + 错题数标记 stale）
// - 服务端字段：overview / priorities[] / plan[] / tips[] + 新增 goal / risks[] / stages[]
//   stages 优先渲染，回退到 plan 数组保证旧数据可用
const C = require('../../utils/cloud.js');
const G = require('../../utils/grade-state.js');
const { friendly } = require('../../utils/err-msg.js');
const VipCache = require('../../utils/vip-cache.js');
const Mastery = require('../../utils/mastery.js');
const R = require('../../utils/routes.js');
const Access = require('../../utils/access.js');
const Log = require('../../utils/log.js');

// _buildInsight 只用 subject/practiced/lastPracticeAt + mastery 判定所需字段，投影掉 AI 大文本
// （aiAnswer/aiExplain/aiSteps/ocrText 等，单条数十 KB）。与 analysis.js / method.js STATS_FIELDS 同步维护。
const STATS_FIELDS = {
  _id: true, subject: true, grade: true, gradeBase: true, term: true,
  practiced: true, lastCorrect: true, lastPracticeAt: true,
  errorType: true, difficulty: true, nextReviewAt: true, mastery: true,
  createdAt: true
};

// 缓存分桶：按年级独立 key，避免初中↔高中切换看到 stale 提示或错位方案
// 旧统一 key '__review_plan_cache' 历史数据会被 _readCache(grade) 视作"非当前年级"自然过期；
// 不主动删除，下次同年级生成时覆盖到新 key，无迁移成本。
const REVIEW_CACHE_KEY_PREFIX = '__review_plan_cache_';
function cacheKeyFor(grade) {
  return REVIEW_CACHE_KEY_PREFIX + (grade || 'all');
}
// 全免费阶段开关，与 method.js / cloudfunctions/aiAnalyzeWrong (REVIEW_PLAN_REQUIRE_VIP) 一致
const REQUIRE_VIP = false;

const MASTERY_WEAK = Mastery.WEAK_LABELS;
const masteryOf = Mastery.labelOf;

Page({
  data: {
    // 页面状态
    state: 'idle',     // idle / loading / done / error / empty
    err: '',

    // AI 方案
    plan: null,        // { overview, goal, priorities[], plan[], stages[], risks[], tips[] }
    savedLabel: '',
    stale: false,

    // 前端规则计算的数据洞察（即使没生成 AI 也展示，让用户感知数据基础）
    insight: null,     // { total, gradeLabel, subjects:[{name, count, pct, color}], weakCnt, neverCnt, staleCnt }

    // VIP / 闸门
    isVip: false,
    requireVip: REQUIRE_VIP
  },

  onLoad() {
    if (REQUIRE_VIP) {
      const user = VipCache.getVipQuick((fresh) => this.setData({ isVip: !!(fresh && fresh.vip) }));
      this.setData({ isVip: !!(user && user.vip) });
    }
    this._buildInsight();
  },

  // 构建数据洞察——展示「AI 基于什么数据生成的」，让付费用户感知是真分析
  async _buildInsight() {
    await C.ready();
    let wrongs = [];
    try {
      wrongs = await C.getAll(C.db().collection('wrongs').orderBy('createdAt', 'desc').field(STATS_FIELDS), 1000);
    } catch (e) {
      wrongs = wx.getStorageSync('wrongList') || [];
    }
    const grade = G.getGrade();
    wrongs = G.filterList(wrongs, grade);
    const total = wrongs.length;
    if (!total) {
      this.setData({ state: 'empty' });
      return;
    }

    // 学科分布
    const bySub = {};
    wrongs.forEach(w => { const s = w.subject || '其他'; bySub[s] = (bySub[s] || 0) + 1; });
    const palette = ['#3ec28f', '#e2a04a', '#5ba8f5', '#e3504e', '#9b6bb8', '#5fb09f', '#b5803a'];
    const subjects = Object.entries(bySub)
      .sort((a, b) => b[1] - a[1])
      .slice(0, 6)
      .map(([name, count], i) => ({
        name,
        count,
        pct: Math.round(count / total * 100),
        color: palette[i % palette.length]
      }));

    // 状态计数
    const now = Date.now();
    const DAY = 86400 * 1000;
    let weakCnt = 0, neverCnt = 0, staleCnt = 0;
    wrongs.forEach(w => {
      if (MASTERY_WEAK.indexOf(masteryOf(w)) >= 0) weakCnt++;
      const p = w.practiced || 0;
      if (p === 0) neverCnt++;
      else {
        const last = w.lastPracticeAt ? new Date(w.lastPracticeAt).getTime() : 0;
        if (last && now - last > 7 * DAY) staleCnt++;
      }
    });

    const gl = G.shortLabel(grade);
    const gradeLabel = (gl && gl !== '年级') ? gl : '';

    const cached = this._readCache(grade, total);

    this.setData({
      insight: { total, gradeLabel, subjects, weakCnt, neverCnt, staleCnt },
      ...cached
    });
  },

  _readCache(grade, total) {
    try {
      const c = wx.getStorageSync(cacheKeyFor(grade));
      // 老路径兜底：若新桶为空，回退看老的统一 key（一次迁移）
      const cached = (c && c.plan) ? c : (() => {
        const old = wx.getStorageSync('__review_plan_cache');
        return (old && old.plan && old.grade === grade) ? old : null;
      })();
      if (cached && cached.plan) {
        return {
          state: 'done',
          plan: this._normalizePlan(cached.plan),
          savedLabel: this._fmtAt(cached.at),
          stale: typeof cached.total === 'number' && cached.total !== total
        };
      }
    } catch (e) { Log.warn('[review-plan] c 失败', e); }
    return { state: 'idle', plan: null, savedLabel: '', stale: false };
  },

  _fmtAt(ts) {
    if (!ts) return '';
    const d = new Date(ts);
    const p = n => String(n).padStart(2, '0');
    return `${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
  },

  // 规范化 AI 返回：把缺字段补 []/'' 防 wxml 出错；stages 缺则从 plan 合成 1 段
  _normalizePlan(raw) {
    const r = raw || {};
    const stages = Array.isArray(r.stages) && r.stages.length
      ? r.stages.map(s => ({ label: String(s.label || ''), items: Array.isArray(s.items) ? s.items : [] }))
      : (Array.isArray(r.plan) && r.plan.length
        ? [{ label: '执行步骤', items: r.plan }]
        : []);
    return {
      overview: r.overview || '',
      goal: r.goal || '',
      priorities: Array.isArray(r.priorities) ? r.priorities : [],
      plan: Array.isArray(r.plan) ? r.plan : [],
      stages,
      risks: Array.isArray(r.risks) ? r.risks : [],
      tips: Array.isArray(r.tips) ? r.tips : []
    };
  },

  async onGenAI() {
    // 全功能 VIP 门禁（3 天试用）：云端 aiAnalyzeWrong 有硬闸，这里提前拦
    if (!Access.ensureAccess()) return;
    if (this.data.state === 'loading') return;

    if (REQUIRE_VIP && !this.data.isVip) {
      wx.showModal({
        title: 'VIP 专属功能',
        content: 'AI 定制复习计划是 VIP 专属功能，开通后即可生成。',
        confirmText: '去开通',
        cancelText: '再看看',
        confirmColor: '#3ec28f',
        success: (r) => { if (r.confirm) wx.navigateTo({ url: R.vip() }); }
      });
      return;
    }

    const stored = wx.getStorageSync('privacyAgreed') || {};
    if (!stored.v) {
      wx.showModal({
        title: '请先同意隐私协议',
        content: '请返回首页阅读并同意服务协议与隐私政策后再使用 AI 功能。',
        showCancel: false
      });
      return;
    }

    this.setData({ state: 'loading', err: '' });
    try {
      const userGrade = G.currentUserGrade();
      const r = await C.call('aiAnalyzeWrong', { op: 'reviewPlan', userGrade });
      if (!r || !r.ok) {
        this.setData({ state: 'error', err: friendly(r || 'AI 生成失败') });
        return;
      }
      const plan = this._normalizePlan(r);
      this.setData({
        state: 'done',
        plan,
        savedLabel: this._fmtAt(Date.now()),
        stale: false
      });
      try {
        const grade = G.getGrade();
        const total = (this.data.insight && this.data.insight.total) || (wx.getStorageSync('wrongList') || []).length;
        wx.setStorageSync(cacheKeyFor(grade), {
          at: Date.now(),
          grade,
          total,
          plan: r
        });
      } catch (e) { Log.warn('[review-plan] total 失败', e); }
    } catch (e) {
      this.setData({ state: 'error', err: friendly(e) });
    }
  },

  onRetry() { this.onGenAI(); },
  goCompose() { wx.navigateTo({ url: R.wrongCompose() }); },
  goAll() { wx.navigateTo({ url: R.wrongAll() }); },
  goShoot() { wx.navigateTo({ url: R.shootWrong() }); },
  goVip() { wx.navigateTo({ url: R.vip() }); }
});
