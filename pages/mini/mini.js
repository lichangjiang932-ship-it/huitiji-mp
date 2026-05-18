Page({
  data: {
    msgs: [
      { who: 'bot', text: '你好呀！我是布抄 · 小布，可以帮你整理错题、推荐复习计划。' }
    ],
    input: ''
  },
  back() { wx.navigateBack(); },
  onInput(e) { this.setData({ input: e.detail.value }); },
  send() {
    const t = (this.data.input || '').trim();
    if (!t) return;
    const msgs = [...this.data.msgs, { who: 'me', text: t }];
    this.setData({ msgs, input: '' });
    setTimeout(() => {
      this.setData({
        msgs: [...this.data.msgs, { who: 'bot', text: '小布 AI 待接入大模型 API（豆包/通义/Kimi 任选）。' }]
      });
    }, 600);
  }
});
