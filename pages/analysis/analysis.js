Page({
  data: {
    masteryData: [
      { label: '完全不懂', val: 1 },
      { label: '略懂',     val: 0 },
      { label: '基本掌握', val: 0 },
      { label: '完全掌握', val: 0 }
    ],
    composeData: [],
    accuracyData: []
  },
  onLoad() {
    const today = new Date();
    const dates = [];
    for (let i = 6; i >= 0; i--) {
      const d = new Date(today);
      d.setDate(d.getDate() - i);
      dates.push({ label: (d.getMonth()+1) + '/' + d.getDate(), val: 0 });
    }
    this.setData({ composeData: dates, accuracyData: dates });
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
