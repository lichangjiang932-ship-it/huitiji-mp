Page({
  data: {
    tabs: ['全部', '系统', '互动'],
    activeTab: 0,
    list: []
  },
  onShow() {
    // 真实数据从云读，这里先用 mock
    const stored = wx.getStorageSync('messages') || this.defaultMessages();
    if (!wx.getStorageSync('messages')) {
      wx.setStorageSync('messages', stored);
    }
    this.setData({ list: stored });
  },
  defaultMessages() {
    return [
      { id: 'm1', type: '系统', title: '欢迎使用布抄', body: '点击拍照按钮，开始你的第一道错题收集吧！', at: '刚刚', read: false },
      { id: 'm2', type: '系统', title: '试用期开启', body: '您的 7 天会员试用已开通，珍惜每一次组卷机会。', at: '昨天', read: true },
      { id: 'm3', type: '互动', title: '小布提醒', body: '该复习了！你已经 3 天没有练习了～', at: '3 天前', read: true }
    ];
  },
  back() { wx.navigateBack(); },
  switchTab(e) { this.setData({ activeTab: parseInt(e.currentTarget.dataset.i) }); },
  read(e) {
    const id = e.currentTarget.dataset.id;
    const list = this.data.list.map(x => x.id === id ? { ...x, read: true } : x);
    this.setData({ list });
    wx.setStorageSync('messages', list);
  },
  markAllRead() {
    const list = this.data.list.map(x => ({ ...x, read: true }));
    this.setData({ list });
    wx.setStorageSync('messages', list);
    wx.showToast({ title: '已全部标记已读' });
  },
  clearAll() {
    wx.showModal({
      title: '清空消息',
      content: '确定清空所有消息吗？',
      success: r => {
        if (!r.confirm) return;
        wx.setStorageSync('messages', []);
        this.setData({ list: [] });
      }
    });
  }
});
