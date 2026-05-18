Page({
  data: {
    current: 0,
    slides: [
      {
        bg: '#fff5e0',
        title: '一拍即收',
        sub: '错题图片自动归类\n再也不用手抄一遍',
        illu: 'camera'
      },
      {
        bg: '#e8f7ef',
        title: '智能组卷',
        sub: '勾选错题一键打印\n反复练习直到掌握',
        illu: 'printer'
      },
      {
        bg: '#eef4ff',
        title: '复习分析',
        sub: '掌握情况图表化\n哪科薄弱一目了然',
        illu: 'chart'
      }
    ]
  },
  swipe(e) {
    this.setData({ current: e.detail.current });
  },
  skip() { this.finish(); },
  next() {
    if (this.data.current < this.data.slides.length - 1) {
      this.setData({ current: this.data.current + 1 });
    } else {
      this.finish();
    }
  },
  finish() {
    wx.setStorageSync('onboardingDone', 1);
    wx.reLaunch({ url: '/pages/home/home' });
  }
});
