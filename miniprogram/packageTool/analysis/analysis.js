const C = require('../../utils/cloud.js');
const G = require('../../utils/grade-state.js');
const { SUBJECTS_ALL } = require('../../utils/constants.js');
const Mastery = require('../../utils/mastery.js');
const PaperCache = require('../../utils/paper-cache.js');
const Access = require('../../utils/access.js');
const R = require('../../utils/routes.js');
const Streak = require('../../utils/streak.js');
const _kd = require('../../utils/knowledge-data.js');
const { friendly } = require('../../utils/err-msg.js');
const Log = require('../../utils/log.js');

// 6 档掌握程度（单一口径，见 utils/mastery.js）
const MASTERY = Mastery.MASTERY_LABELS;

// 统计只读元信息字段（labelOf 熟练度因子 + 学科/年级过滤 + 日期分桶），投影掉 AI 大文本
// （aiAnswer/aiExplain/ocrText 等单条数十 KB）。字段集与拉取逻辑统一收敛到 utils/stat-cache.js
// （三统计页共享 30s TTL 缓存，避免重复拉 1000 条 × 50 次请求）。
const { getWrongsStats } = require('../../utils/stat-cache.js');

function fmtMMDD(d) {
  const m = d.getMonth() + 1, day = d.getDate();
  return `${m}.${day}`;
}
function fmtFull(d) {
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${d.getFullYear()}.${m}.${day}`;
}
// 本地日期 → 'YYYY-MM-DD' (不走 UTC)
function fmtISO(d) {
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${d.getFullYear()}-${m}-${day}`;
}
function parseISO(s) {
  const [y, m, d] = String(s).split('-').map(Number);
  return new Date(y, (m||1) - 1, d || 1);
}
function addDays(d, n) { const r = new Date(d); r.setDate(r.getDate() + n); return r; }

Page({
  data: {
    // —— 统计周期（默认今天往前 7 天）——
    startDate: '',           // 'YYYY-MM-DD'
    endDate: '',
    rangeLabel: '',          // '5.12-5.18'
    rangeLabelFull: '',      // '2026.05.12-2026.05.18'
    dates: [],               // [{label,key,val}]

    // —— picker 弹层 ——
    pickerVisible: false,
    pickerYears: [], pickerMonths: [], pickerDays: [],
    pickerValue: [0, 0, 0],

    // —— 科目 sheet ——
    subjects: SUBJECTS_ALL,
    activeSubject: '全部科目',
    subjectSheetVisible: false,
    subjectFor: '',  // 'compose' / 'accuracy'  (各自独立)
    composeSubject: '全部科目',
    accuracySubject: '全部科目',

    masteryLabels: MASTERY,
    masteryData: MASTERY.map(label => ({ label, val: 0 })),
    composeData: [],
    accuracyData: [],
    totalWrong: 0,
    chartsReady: false,
    // ★ VIP 专属：未开通展示开通引导，不渲染报告内容
    needVip: false,
    // ★ 学情深度：总览 / 薄弱知识点 / 错因分布 / AI 学情小结
    overview: { total: 0, masteredPct: 0, weak: 0, never: 0, overdue: 0, streak: 0 },
    weakKps: [],
    errorDist: [],
    report: null,
    reportLoading: false,
    // 任何弹层打开时为 true，让 canvas 从 DOM 移除（原生组件穿透修复）
    sheetsOpen: false,

    // 缓存原始数据用于切科目重算 (不走 setData, 避免序列化开销)
    // _wrongs / _papers 直接挂在 this
  },

  onLoad() {
    // ★ 学情分析为 VIP/试用专属：未开通只展示开通引导，不拉数据。
    // 缓存冷启动可能先按放行，后台同步回来若实为未开通则补置 needVip（AI 报告云端仍硬闸兜底）。
    const access = Access.getAccess((fresh) => {
      if (this._unloaded || !fresh) return;
      if (fresh.allowed && this.data.needVip) { this.setData({ needVip: false }); this._initAndFetch(); }
      else if (!fresh.allowed && !this.data.needVip) this.setData({ needVip: true });
    });
    if (!access.allowed) { this.setData({ needVip: true }); return; }
    this._initAndFetch();
  },
  onUnload() { this._unloaded = true; },
  _initAndFetch() {
    // 默认本周（周一到周日）
    const today = new Date();
    const day = today.getDay() || 7;  // 周日 = 0 → 7
    const monday = addDays(today, 1 - day);
    const sunday = addDays(monday, 6);
    this.setRange(monday, sunday);
    this._skipNextShow = true;
    this.fetchAndCompute();
  },
  onShow() {
    if (this.data.needVip) {
      // 可能用户刚开通会员返回 → 复查放行
      const a = Access.getAccess();
      if (a.allowed) { this.setData({ needVip: false }); this._initAndFetch(); }
      return;
    }
    if (this._skipNextShow) {
      this._skipNextShow = false;
      return;
    }
    // 返回本页时刷新（不重置日期范围选择）
    if (this.data.startDate) this.fetchAndCompute();
  },

  setRange(start, end) {
    if (start > end) { const tmp = start; start = end; end = tmp; }
    const dates = [];
    for (let i = 0; ; i++) {
      const d = addDays(start, i);
      dates.push({ label: fmtMMDD(d), key: d.toDateString(), val: 0 });
      if (d.toDateString() === end.toDateString()) break;
      if (i > 90) break;  // 安全上限
    }
    this.setData({
      startDate: fmtISO(start),
      endDate:   fmtISO(end),
      rangeLabel: `${fmtMMDD(start)}-${fmtMMDD(end)}`,
      rangeLabelFull: `${fmtFull(start)}-${fmtFull(end)}`,
      dates
    });
  },

  async fetchAndCompute() {
    if (this._fetching) {
      this._needsRefresh = true;
      return;
    }
    this._fetching = true;
    // 2026-09：整个函数体包 try/finally 释放 _fetching 锁。
    // 原来 await C.ready() 在 try 之外且锁无 finally —— 而 ready() 在「隐私未同意」时会
    // **reject**（cloud.js:25），一旦 reject，_fetching 永远停在 true，本页此后永久不刷新
    // （cloud.js:19-25 的注释正是在警示这个回归）。
    try {
      await C.ready();
      let wrongs = [], papers = [];
      try {
        // P1-10（2026-09）：三统计页共享 30s TTL 缓存，重复进入不再重复拉 1000 条（50 次请求）。
        wrongs = await getWrongsStats(C);
      } catch (e) {
        wrongs = wx.getStorageSync('wrongList') || [];
      }
      try {
        papers = await C.getAll(C.db().collection('papers').orderBy('createdAt','desc'), 200);
        if (papers.length < 200) PaperCache.replace(papers);
        else PaperCache.merge(papers);
      } catch (e) {
        papers = PaperCache.get();
      }
      this._wrongs = wrongs;
      this._papers = papers;
      this.setData({ totalWrong: wrongs.length });
      this.recompute();
    } catch (e) {
      // 读不到就退回本地镜像算分，绝不把页面卡在 loading
      Log.warn('[analysis] fetchAndCompute 失败，退回本地数据', e);
      if (!this._wrongs) this._wrongs = wx.getStorageSync('wrongList') || [];
      if (!this._papers) this._papers = PaperCache.get();
      try { this.recompute(); } catch (e2) { Log.warn('[analysis] recompute 失败', e2); }
    } finally {
      this._fetching = false;
    }
    if (this._needsRefresh) {
      this._needsRefresh = false;
      this.fetchAndCompute();
    }
  },

  recompute() {
    const grade = G.getGrade();
    const wrongs = G.filterList(this._wrongs || [], grade);
    const papers = G.filterList(this._papers || [], grade);
    const { dates, composeSubject, accuracySubject, activeSubject } = this.data;
    const start = parseISO(this.data.startDate);
    const end = addDays(parseISO(this.data.endDate), 1);  // 含 endDate

    // —— 掌握程度（按学科过滤） ——
    const wForMastery = activeSubject === '全部科目'
      ? wrongs : wrongs.filter(w => w.subject === activeSubject);
    const masteryCnt = {};
    MASTERY.forEach(l => masteryCnt[l] = 0);
    wForMastery.forEach(w => {
      // 单一口径：由数值分（含错因/难度/逾期）映射档位，不再只数练习次数
      const bucket = Mastery.labelOf(w);
      masteryCnt[bucket] = (masteryCnt[bucket] || 0) + 1;
    });
    const masteryData = MASTERY.map(label => ({ label, val: masteryCnt[label] || 0 }));

    // —— 组卷次数（日期分桶 + 学科过滤） ——
    const composeData = dates.map(d => ({ ...d, val: 0 }));
    const composeKeyMap = new Map(composeData.map((d, i) => [d.key, i]));
    papers
      .filter(p => composeSubject === '全部科目' || (p.subject === composeSubject) ||
                   (Array.isArray(p.subjects) && p.subjects.indexOf(composeSubject) >= 0))
      .forEach(p => {
        const t = p.createdAt ? new Date(p.createdAt) : null;
        if (!t || t < start || t >= end) return;
        const idx = composeKeyMap.get(t.toDateString());
        if (idx != null) composeData[idx].val++;
      });

    // —— 练习正确率（日期分桶 + 学科过滤） ——
    const acc = dates.map(d => ({ ...d, val: 0, _total: 0, _right: 0 }));
    const accKeyMap = new Map(acc.map((d, i) => [d.key, i]));
    wrongs
      .filter(w => accuracySubject === '全部科目' || w.subject === accuracySubject)
      .forEach(w => {
        if (!w.lastPracticeAt) return;
        const t = new Date(w.lastPracticeAt);
        if (t < start || t >= end) return;
        const idx = accKeyMap.get(t.toDateString());
        if (idx != null) {
          acc[idx]._total++;
          if (w.lastCorrect) acc[idx]._right++;
        }
      });
    const accuracyData = acc.map(d => ({
      label: d.label, key: d.key,
      val: d._total ? Math.round(d._right / d._total * 100) : 0
    }));

    // ★ 学情深度聚合（用同一份 grade 过滤后的 wrongs）：总览 / 薄弱知识点 / 错因分布
    const deep = this._computeDeep(wrongs);

    this.setData({ masteryData, composeData, accuracyData, chartsReady: true, ...deep }, () => setTimeout(() => {
      this.drawLine('c-mastery', masteryData, '#3ec28f');
      this.drawLine('c-compose', composeData, '#5ba8f5');
      this.drawLine('c-accuracy', accuracyData, '#e2a04a', '%');
    }, 80));
  },

  // 从 grade 过滤后的 wrongs 算出：学习状态总览 / 薄弱知识点 Top / 错因分布
  _computeDeep(wrongs) {
    const now = Date.now();
    let mastered = 0, weak = 0, never = 0, overdue = 0;
    const kpMap = {};
    const errMap = {};
    wrongs.forEach(w => {
      const t = Mastery.tierOf(w);          // { index, percent, ... }
      if (t.index >= 3) mastered++;         // 完全懂 及以上
      if (t.index <= 1) weak++;             // 完全不懂 / 略懂
      if ((w.practiced || 0) === 0) never++;
      if (w.nextReviewAt && new Date(w.nextReviewAt).getTime() < now) overdue++;
      // 薄弱知识点：按出现次数 + 平均掌握度
      const ks = (Array.isArray(w.knowledgePoints) && w.knowledgePoints.length)
        ? w.knowledgePoints : (Array.isArray(w.knowledge) ? w.knowledge : []);
      ks.forEach(k => {
        if (!k) return;
        if (!kpMap[k]) kpMap[k] = { name: k, count: 0, sumPct: 0 };
        kpMap[k].count++; kpMap[k].sumPct += t.percent;
      });
      // 错因分布
      if (w.errorType) errMap[w.errorType] = (errMap[w.errorType] || 0) + 1;
    });
    const total = wrongs.length;
    let streak = 0;
    try { streak = Streak.getStreak().currentStreak || 0; } catch (e) { Log.warn('[analysis] knowledgePoints 失败', e); }
    const overview = {
      total,
      masteredPct: total ? Math.round(mastered / total * 100) : 0,
      weak, never, overdue, streak
    };
    const weakKps = Object.values(kpMap)
      .map(o => ({ name: o.name, count: o.count, avg: Math.round(o.sumPct / o.count) }))
      .sort((a, b) => a.avg - b.avg || b.count - a.count)  // 掌握度低 / 错得多 在前
      .slice(0, 8);
    const errTotal = Object.values(errMap).reduce((a, b) => a + b, 0);
    const errorDist = Object.entries(errMap)
      .map(([id, c]) => ({ id, name: _kd.errorNameOf(id), count: c, pct: errTotal ? Math.round(c / errTotal * 100) : 0 }))
      .sort((a, b) => b.count - a.count);
    return { overview, weakKps, errorDist };
  },

  // ★ AI 学情小结：把云端聚合的统计喂模型 → 家长向诊断 + 提分建议（VIP/试用专属，云端 report 桶限额）
  async genReport() {
    if (this.data.reportLoading) return;
    if (!Access.ensureAccess()) return;
    if (!this._wrongs || !this._wrongs.length) { wx.showToast({ title: '还没有错题，先收集几道', icon: 'none' }); return; }
    this.setData({ reportLoading: true });
    try {
      await C.ready();
      const grade = G.getGrade();
      const r = await C.call('aiAnalyzeWrong', {
        op: 'learningReport',
        userGrade: grade && grade !== '不限年级' ? grade : ''
      });
      if (r && r.ok) {
        this.setData({ report: {
          summary: r.summary || '',
          weakAreas: r.weakAreas || [],
          whyWrong: r.whyWrong || '',
          nextSteps: r.nextSteps || [],
          encouragement: r.encouragement || ''
        } });
      } else {
        wx.showToast({ title: friendly(r || '生成失败'), icon: 'none' });
      }
    } catch (e) {
      wx.showToast({ title: friendly(e), icon: 'none' });
    } finally {
      this.setData({ reportLoading: false });
    }
  },

  goVip() { wx.navigateTo({ url: R.vip() }); },

  back() { wx.navigateBack(); },

  // 用缓存数据重绘三张图（canvas 被 wx:if 重建后调用）
  _redrawCharts() {
    const { masteryData, composeData, accuracyData } = this.data;
    setTimeout(() => {
      this.drawLine('c-mastery', masteryData, '#3ec28f');
      this.drawLine('c-compose', composeData, '#5ba8f5');
      this.drawLine('c-accuracy', accuracyData, '#e2a04a', '%');
    }, 80);
  },

  // —— 日期 picker ——
  openPicker() {
    const now = new Date(this.data.startDate || Date.now());
    const years = [], months = [], days = [];
    const ty = new Date().getFullYear();
    // 年份范围固定覆盖当前年 ±2，同时确保 startDate 所在年也在范围内
    const sy = now.getFullYear();
    const minY = Math.min(ty - 2, sy);
    const maxY = Math.max(ty + 2, sy);
    for (let y = minY; y <= maxY; y++) years.push(y + '年');
    for (let m = 1; m <= 12; m++) months.push(String(m).padStart(2,'0') + '月');
    const daysInMonth = new Date(sy, now.getMonth() + 1, 0).getDate();
    for (let d = 1; d <= daysInMonth; d++) days.push(String(d).padStart(2,'0') + '日');
    // indexOf 保证 ≥ 0，防止 picker-view value=-1 导致渲染层崩溃
    const yearIdx = Math.max(0, years.indexOf(sy + '年'));
    this.setData({
      pickerVisible: true,
      sheetsOpen: true,
      pickerYears: years, pickerMonths: months, pickerDays: days,
      pickerValue: [yearIdx, now.getMonth(), now.getDate() - 1]
    });
  },
  closePicker() {
    this.setData({ pickerVisible: false, sheetsOpen: false }, () => this._redrawCharts());
  },
  onPickerChange(e) {
    const v = e.detail.value.slice();
    // 月份变了重算 days
    const y = parseInt(this.data.pickerYears[v[0]]);
    const m = parseInt(this.data.pickerMonths[v[1]]);
    const dim = new Date(y, m, 0).getDate();
    const days = [];
    for (let d = 1; d <= dim; d++) days.push(String(d).padStart(2,'0') + '日');
    if (v[2] >= days.length) v[2] = days.length - 1;
    this.setData({ pickerDays: days, pickerValue: v });
  },
  confirmPicker() {
    const v = this.data.pickerValue;
    const y = parseInt(this.data.pickerYears[v[0]]);
    const m = parseInt(this.data.pickerMonths[v[1]]);
    const d = parseInt(this.data.pickerDays[v[2]]);
    const start = new Date(y, m - 1, d);
    const end = addDays(start, 6);  // 默认 7 天周
    this.setRange(start, end);
    this.setData({ pickerVisible: false, sheetsOpen: false });
    this.recompute();
  },

  // —— 科目 sheet ——
  openSubjectSheet(e) {
    const target = e.currentTarget.dataset.for;  // 'compose' / 'accuracy' / 'mastery'
    this.setData({ subjectSheetVisible: true, sheetsOpen: true, subjectFor: target });
  },
  closeSubjectSheet() {
    this.setData({ subjectSheetVisible: false, sheetsOpen: false }, () => this._redrawCharts());
  },
  pickSubject(e) {
    const s = e.currentTarget.dataset.s;
    // sheetsOpen 同步关闭，否则 canvas 会一直被 wx:if 隐藏
    const patch = { subjectSheetVisible: false, sheetsOpen: false };
    if (this.data.subjectFor === 'compose')      patch.composeSubject = s;
    else if (this.data.subjectFor === 'accuracy') patch.accuracySubject = s;
    else patch.activeSubject = s;
    this.setData(patch);
    this.recompute();
  },

  // —— 折线图 ——
  drawLine(id, data, color, unit) {
    const q = wx.createSelectorQuery();
    q.select('#' + id).fields({ node: true, size: true }).exec((res) => {
      if (!res[0]) return;
      const canvas = res[0].node;
      const ctx = canvas.getContext('2d');
      // getWindowInfo 新 API（基础库 2.20.1+），老版本回退已废弃的 getSystemInfoSync
      const winInfo = (typeof wx.getWindowInfo === 'function') ? wx.getWindowInfo() : wx.getSystemInfoSync();
      const dpr = winInfo.pixelRatio;
      canvas.width = res[0].width * dpr;
      canvas.height = res[0].height * dpr;
      ctx.scale(dpr, dpr);
      const W = res[0].width, H = res[0].height;
      ctx.clearRect(0, 0, W, H);

      const padL = 32, padR = 16, padT = 24, padB = 36;
      const cw = W - padL - padR, ch = H - padT - padB;
      const rawMax = Math.max(...data.map(d => d.val), 0);
      // Y 轴上缘留白: max 取 rawMax*1.25 且 ≥ 4 (避免圆点贴顶)
      const max = Math.max(Math.ceil(rawMax * 1.25), 4);

      // 网格
      ctx.strokeStyle = '#eef0f3';
      ctx.lineWidth = 1;
      [0, 0.5, 1].forEach(p => {
        const y = padT + ch * (1 - p);
        ctx.beginPath();
        ctx.moveTo(padL, y); ctx.lineTo(W - padR, y); ctx.stroke();
      });

      // Y 轴刻度
      ctx.fillStyle = '#8a8f99';
      ctx.font = '10px sans-serif';
      ctx.textAlign = 'right';
      [0, max/2, max].forEach((v, i) => {
        const y = padT + ch * (1 - i*0.5);
        ctx.fillText(Math.round(v) + (unit || ''), padL - 6, y + 3);
      });

      if (!data.length) return;
      const stepX = data.length > 1 ? cw / (data.length - 1) : 0;
      const pts = data.map((d, i) => ({
        x: padL + i * stepX,
        y: padT + ch * (1 - d.val / max),
        v: d.val
      }));

      // 折线
      ctx.strokeStyle = color;
      ctx.lineWidth = 2;
      ctx.beginPath();
      pts.forEach((p, i) => {
        if (i === 0) ctx.moveTo(p.x, p.y);
        else ctx.lineTo(p.x, p.y);
      });
      ctx.stroke();

      // 圆点 + 数值
      pts.forEach((p, i) => {
        ctx.fillStyle = '#fff';
        ctx.beginPath(); ctx.arc(p.x, p.y, 4, 0, Math.PI * 2); ctx.fill();
        ctx.strokeStyle = color; ctx.lineWidth = 2;
        ctx.beginPath(); ctx.arc(p.x, p.y, 4, 0, Math.PI * 2); ctx.stroke();

        ctx.fillStyle = '#5a606b';
        ctx.font = '10px sans-serif';
        ctx.textAlign = 'center';
        ctx.fillText(String(p.v) + (unit || ''), p.x, p.y - 8);
        // X 轴标签
        ctx.fillText(data[i].label, p.x, H - padB + 16);
      });
    });
  }
});
