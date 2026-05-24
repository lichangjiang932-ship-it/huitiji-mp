Page({
  data: {
    items: []
  },
  onLoad() {
    // P2-4: minor 过滤 mascot/AI 讲题项
    const ag = wx.getStorageSync('privacyAgreed') || {};
    const isMinor = ag.ageGroup === 'minor';
    const all = [
      { icon: 'camera',      t: '错题收集', d: '一拍即收，自动归类到错题本' },
      { icon: 'edit',        t: '试卷擦除', d: '擦除手写笔迹生成空白卷，仅供自测复习' },
      { icon: 'paper-stack', t: '错题组卷', d: '勾选错题自动组成练习卷' },
      { icon: 'chart',       t: '复习分析', d: '掌握情况一目了然' },
      { icon: 'paper-stack', t: 'AI 讲题',  d: '拍题秒解，个性化讲解', _minorHide: true }
    ];
    const items = isMinor ? all.filter(x => !x._minorHide) : all;
    this.setData({ items });
  },
  back() { wx.navigateBack(); },
  goVip() { wx.navigateTo({ url: '/pages/vip/vip' }); }
});
