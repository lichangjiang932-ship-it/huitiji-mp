const C = require('../../utils/cloud.js');

Page({
  data: {
    masteryData: [
      { label: '完全不懂', val: 0 },
      { label: '略懂',     val: 0 },
      { label: '基本掌握', val: 0 },
      { label: '完全掌握', val: 0 }
    ],
    composeData: [],
    accuracyData: [],
    totalWrong: 0
  },
  async onLoad() {
    // 先渲染框架
    const today = new Date();
    const dates = [];
    for (let i = 6; i >= 0; i--) {
      const d = new Date(today);
      d.setDate(d.getDate() - i);
      dates.push({ label: (d.getMonth()+1) + '/' + d.getDate(), val: 0, key: d.toDateString() });
    }
    this.setData({ composeData: [...dates], accuracyData: [...dates] });

    // 拉真数据
    await C.ready();
    // 优先云函数聚合
    let agg = null;
    try { agg = await C.call('statsAggregate', { range: '7d' }); } catch (e) {}

    let wrongs = [];
    let papers = [];
    try {
      const wr = await C.db().collection('wrongs').limit(200).get();
      wrongs = wr.data;
    } catch (e) {
      wrongs = wx.getStorageSync('wrongList') || [];
    }
    try {
      const pr = await C.db().collection('papers').orderBy('createdAt','desc').limit(50).get();
      papers = pr.data;
    } catch (e) {
      papers = wx.getStorageSync('paperList') || [];
    }

    let masteryData, composeData, accuracyData, totalWrong;

    if (agg && agg.ok) {
      // 云端聚合结果
      masteryData = Object.entries(agg.mastery).map(([label, val]) => ({ label, val }));
      composeData = Object.entries(agg.compose).reverse().map(([label, val]) => ({ label, val }));
      // accuracy 只给了综合值, 表格里画一个全柱
      accuracyData = [{ label: '近 7 天', val: agg.accuracy }];
      totalWrong = agg.stats.wrong;
    } else {
      // 本地兑底聚合 (原逻辑)
    const masteryCnt = { '完全不懂': 0, '略懂': 0, '基本掌握': 0, '完全掌握': 0 };
    wrongs.forEach(w => {
      const p = w.practiced || 0;
      let bucket;
      if (w.mastery) bucket = w.mastery;
      else if (p === 0) bucket = '完全不懂';
      else if (p === 1) bucket = '略懂';
      else if (p === 2) bucket = '基本掌握';
      else bucket = '完全掌握';
      masteryCnt[bucket]++;
    });
    const masteryData2 = Object.entries(masteryCnt).map(([label, val]) => ({ label, val }));

    // 组卷次数：近 7 天 papers 分布
    const composeData2 = dates.map(d => ({ ...d }));
    papers.forEach(p => {
      if (!p.createdAt) return;
      const t = new Date(p.createdAt).toDateString();
      const idx = composeData2.findIndex(d => d.key === t);
      if (idx >= 0) composeData2[idx].val++;
    });

    // 练习正确率：按日该天 正确/总数 (没数据 → 均为 0)
    const accuracyData2 = dates.map(d => ({ ...d }));
    wrongs.forEach(w => {
      if (!w.lastPracticeAt) return;
      const t = new Date(w.lastPracticeAt).toDateString();
      const idx = accuracyData2.findIndex(d => d.key === t);
      if (idx >= 0) {
        accuracyData2[idx].__total = (accuracyData2[idx].__total || 0) + 1;
        if (w.lastCorrect) accuracyData2[idx].__right = (accuracyData2[idx].__right || 0) + 1;
      }
    });
    accuracyData2.forEach(d => {
      d.val = d.__total ? Math.round((d.__right || 0) / d.__total * 100) : 0;
    });

      masteryData = masteryData2;
      composeData = composeData2;
      accuracyData = accuracyData2;
      totalWrong = wrongs.length;
    }

    this.setData({ masteryData, composeData, accuracyData, totalWrong: wrongs.length });
    setTimeout(() => {
      this.drawBar('c-mastery', this.data.masteryData, '#3ec28f');
      this.drawBar('c-compose', this.data.composeData, '#5ba8f5');
      this.drawBar('c-accuracy', this.data.accuracyData, '#e2a04a', '%');
    }, 80);
  },
  back() { wx.navigateBack(); },

  drawBar(id, data, color, unit) {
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

      const padL = 32, padR = 16, padT = 16, padB = 36;
      const cw = W - padL - padR, ch = H - padT - padB;
      const max = Math.max(...data.map(d => d.val), 1);
      const bw = cw / data.length * 0.55;
      const gap = cw / data.length * 0.45;

      // 网格 + Y 轴 0
      ctx.strokeStyle = '#eef0f3';
      ctx.lineWidth = 1;
      [0, 0.5, 1].forEach(p => {
        const y = padT + ch * (1 - p);
        ctx.beginPath();
        ctx.moveTo(padL, y); ctx.lineTo(W - padR, y); ctx.stroke();
      });

      ctx.fillStyle = '#8a8f99';
      ctx.font = '10px sans-serif';
      ctx.textAlign = 'right';
      [0, max/2, max].forEach((v, i) => {
        const y = padT + ch * (1 - i*0.5);
        ctx.fillText(Math.round(v) + (unit || ''), padL - 6, y + 3);
      });

      // 柱
      data.forEach((d, i) => {
        const x = padL + i * (bw + gap) + gap/2;
        const h = ch * (d.val / max);
        const y = padT + ch - h;
        ctx.fillStyle = color;
        // 圆角柱
        const r = Math.min(bw/2, 6);
        ctx.beginPath();
        ctx.moveTo(x + r, y);
        ctx.lineTo(x + bw - r, y);
        ctx.arcTo(x + bw, y, x + bw, y + r, r);
        ctx.lineTo(x + bw, y + h);
        ctx.lineTo(x, y + h);
        ctx.lineTo(x, y + r);
        ctx.arcTo(x, y, x + r, y, r);
        ctx.closePath();
        ctx.fill();

        ctx.fillStyle = '#5a606b';
        ctx.font = '10px sans-serif';
        ctx.textAlign = 'center';
        ctx.fillText(d.label, x + bw/2, H - padB + 16);
      });
    });
  }
});
