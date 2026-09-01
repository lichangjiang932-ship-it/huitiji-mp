// pages/method/method · 专属复习方法
// 基于本人错题的真实分布（学科 / 掌握度 / 遗忘曲线）用规则生成个性化复习建议，
// 不调 AI，零配额成本。数据口径与 analysis 页一致。
//
// 2026-06-02: AI 定制复习方案搬到独立 review-plan 页（packageTool 子包）。
// 本页只保留入口卡片，命中本地缓存时显示「已生成 · MM-DD HH:mm」+ stale 提示。
const C = require('../../utils/cloud.js');
const G = require('../../utils/grade-state.js');
const Mastery = require('../../utils/mastery.js');
const R = require('../../utils/routes.js');
const Log = require('../../utils/log.js');

// AI 复习方案本地缓存 key —— 与 review-plan 页共用，按年级分桶（避免跨学段 stale 误报）
const REVIEW_CACHE_KEY_PREFIX = '__review_plan_cache_';
function cacheKeyFor(grade) {
  return REVIEW_CACHE_KEY_PREFIX + (grade || 'all');
}

// 熟练度档位 → 单一口径（utils/mastery.js）：由数值分映射，含两条业务修正
const MASTERY_WEAK = Mastery.WEAK_LABELS;   // 完全不懂 + 略懂
const masteryOf = Mastery.labelOf;

// 规则建议只读这些字段（与 analysis.js 的 STATS_FIELDS 同步维护），投影掉 AI 大文本。
const STATS_FIELDS = {
  _id: true, subject: true, grade: true, gradeBase: true, term: true,
  practiced: true, lastCorrect: true, lastPracticeAt: true,
  errorType: true, difficulty: true, nextReviewAt: true, mastery: true,
  createdAt: true
};

Page({
  data: {
    loading: true,
    empty: false,
    total: 0,
    subtitle: '',
    topSubject: '',   // 跳转用；'其他' 视为无明确学科
    cards: [],

    // —— AI 入口卡（详情都在 review-plan 页）——
    aiCachedLabel: '', // 缓存命中显示「上次 MM-DD HH:mm」
    aiStale: false     // 缓存生成后错题数变化 → 提示可重新生成
  },

  onLoad() {
    this._compute();
  },
  // 从 review-plan 返回时刷新入口卡的「已生成」标
  onShow() {
    if (!this.data.loading) this._refreshAiCacheLabel();
  },

  async _compute() {
    await C.ready();
    let wrongs = [];
    try {
      // 规则建议只用 学科/练习/掌握度因子/年级 字段，投影掉 AI 大文本（同 analysis 页）。
      wrongs = await C.getAll(
        C.db().collection('wrongs').orderBy('createdAt', 'desc').field(STATS_FIELDS), 1000);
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

    const aiState = this._readAiCacheState(grade, total);
    this.setData({
      loading: false,
      empty: false,
      total,
      subtitle,
      topSubject: topSub === '其他' ? '' : topSub,
      cards,
      ...aiState
    });
  },

  _refreshAiCacheLabel() {
    const grade = G.getGrade();
    this.setData(this._readAiCacheState(grade, this.data.total));
  },

  // 读 AI 复习方案缓存状态（只为入口卡 label/stale 标，详情在 review-plan 页展示）
  // 按年级桶优先，回退到老的统一 key（一次迁移期兼容）
  _readAiCacheState(grade, total) {
    try {
      let c = wx.getStorageSync(cacheKeyFor(grade));
      if (!(c && c.plan)) {
        const old = wx.getStorageSync('__review_plan_cache');
        if (old && old.plan && old.grade === grade) c = old;
      }
      if (c && c.plan) {
        return {
          aiCachedLabel: this._fmtAt(c.at),
          aiStale: typeof c.total === 'number' && c.total !== total
        };
      }
    } catch (e) { Log.warn('[method] _readAiCacheState 失败', e); }
    return { aiCachedLabel: '', aiStale: false };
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
      wx.navigateTo({ url: R.wrongBySubject(this.data.topSubject) });
    } else if (act === 'forgot') {
      wx.navigateTo({ url: R.wrongNeverPracticed() });
    } else {
      wx.navigateTo({ url: R.wrongAll() });
    }
  },
  goCompose() { wx.navigateTo({ url: R.wrongCompose() }); },
  goAll() { wx.navigateTo({ url: R.wrongAll() }); },
  goShoot() { wx.navigateTo({ url: R.shootWrong() }); },

  // AI 详情整体搬到独立页 review-plan，闸门 + 调云端 + 渲染都在那边完成
  goReviewPlan() { wx.navigateTo({ url: R.reviewPlan() }); }
});
