const C = require('../../utils/cloud.js');
const G = require('../../utils/grade-state.js');
const { SUBJECTS_ALL } = require('../../utils/constants.js');
const Mastery = require('../../utils/mastery.js');
const PaperCache = require('../../utils/paper-cache.js');

// 6 档掌握程度（单一口径，见 utils/mastery.js）
const MASTERY = Mastery.MASTERY_LABELS;

// 统计只读这些字段：labelOf 熟练度因子(practiced/lastCorrect/errorType/difficulty/nextReviewAt)
// + 学科/年级过滤 + 日期分桶。不投影会把 aiAnswer/aiExplain/ocrText 等大文本整库拉下
// （1000 条 × 数十 KB），白耗流量耗时。与 method.js 的 STATS_FIELDS 同步维护。
const STATS_FIELDS = {
  _id: true, subject: true, grade: true, gradeBase: true, term: true,
  practiced: true, lastCorrect: true, lastPracticeAt: true,
  errorType: true, difficulty: true, nextReviewAt: true, mastery: true,
  createdAt: true
};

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
    // 任何弹层打开时为 true，让 canvas 从 DOM 移除（原生组件穿透修复）
    sheetsOpen: false,

    // 缓存原始数据用于切科目重算 (不走 setData, 避免序列化开销)
    // _wrongs / _papers 直接挂在 this
  },

  onLoad() {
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
    await C.ready();
    let wrongs = [], papers = [];
    try {
      // 统计只用到 学科/练习/掌握度因子/年级/时间 字段。不投影会把 aiAnswer/aiExplain/
      // ocrText 等大文本整库拉下来（1000 条 × 数十 KB），白耗流量与耗时。
      wrongs = await C.getAll(
        C.db().collection('wrongs').orderBy('createdAt','desc').field(STATS_FIELDS), 1000);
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
    this._fetching = false;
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

    this.setData({ masteryData, composeData, accuracyData, chartsReady: true }, () => setTimeout(() => {
      this.drawLine('c-mastery', masteryData, '#3ec28f');
      this.drawLine('c-compose', composeData, '#5ba8f5');
      this.drawLine('c-accuracy', accuracyData, '#e2a04a', '%');
    }, 80));
  },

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
      const dpr = wx.getSystemInfoSync().pixelRatio;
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
