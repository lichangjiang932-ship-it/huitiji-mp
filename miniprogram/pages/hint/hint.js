Page({
  data: {
    items: [
      { icon: 'camera',      t: '错题收集', d: '一拍即收，自动归类到错题本' },
      { icon: 'edit',        t: '试卷擦除', d: '擦除手写笔迹生成空白卷，仅供自测复习' },
      { icon: 'paper-stack', t: '错题组卷', d: '勾选错题自动组成练习卷' },
      { icon: 'chart',       t: '复习分析', d: '掌握情况一目了然' },
      { icon: 'mascot',      t: 'AI 小布',  d: '问题秒答，个性化推荐' }
    ]
  },
  back() { wx.navigateBack(); },
  goVip() { wx.navigateTo({ url: '/pages/vip/vip' }); }
});
