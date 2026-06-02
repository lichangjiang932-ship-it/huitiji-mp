const C = require('../../utils/cloud.js');

Page({
  data: {
    tabs: ['全部', '系统', '互动'],
    activeTab: 0,
    list: []
  },
  async onShow() {
    // P2-4: minor 过滤互动类 push (只看系统公告)
    const ag = wx.getStorageSync('privacyAgreed') || {};
    const isMinor = ag.ageGroup === 'minor';
    this.setData({ tabs: isMinor ? ['全部', '系统'] : ['全部', '系统', '互动'] });
    // 云读成功 → 以云为准（为空则显示空列表，不再压本地 mock）。
    // 云调用异常 → 才走本地兑底（未入库/离线场景）。
    let list = null;
    let cloudOk = false;
    try {
      await C.ready();
      const r = await C.db().collection('messages').orderBy('createdAt', 'desc').limit(50).get();
      cloudOk = true;
      list = (r.data || []).map(x => ({
        id: x._id, type: x.type || '系统', title: x.title,
        body: x.body, at: this.fmt(x.createdAt), read: !!x.read
      }));
    } catch (e) {
      cloudOk = false;
    }
    if (!cloudOk) {
      list = wx.getStorageSync('messages') || this.defaultMessages();
      if (!wx.getStorageSync('messages')) wx.setStorageSync('messages', list);
    }
    if (isMinor) list = (list || []).filter(x => x.type !== '互动');
    this.setData({ list: list || [] });
  },
  fmt(d) {
    if (!d) return '';
    const t = new Date(d).getTime();
    const diff = Date.now() - t;
    if (diff < 60000) return '刚刚';
    if (diff < 3600000) return Math.floor(diff/60000) + ' 分钟前';
    if (diff < 86400000) return Math.floor(diff/3600000) + ' 小时前';
    return Math.floor(diff/86400000) + ' 天前';
  },
  defaultMessages() {
    return [
      { id: 'm1', type: '系统', title: '欢迎使用汇题辑', body: '点击拍照按钮，开始你的第一道错题收集吧！', at: '刚刚', read: false },
      { id: 'm3', type: '互动', title: '复习提醒', body: '该复习了！你已经 3 天没有练习了。', at: '3 天前', read: true }
    ];
  },
  back() { wx.navigateBack(); },
  switchTab(e) { this.setData({ activeTab: parseInt(e.currentTarget.dataset.i) }); },
  async read(e) {
    const id = e.currentTarget.dataset.id;
    const list = this.data.list.map(x => x.id === id ? { ...x, read: true } : x);
    this.setData({ list });
    wx.setStorageSync('messages', list);
    try { await C.call('markRead', { id }); } catch (e) {}
  },
  async markAllRead() {
    const list = this.data.list.map(x => ({ ...x, read: true }));
    this.setData({ list });
    wx.setStorageSync('messages', list);
    try { await C.call('markRead', { all: true }); } catch (e) {}
    wx.showToast({ title: '已全部标记已读' });
  },
  clearAll() {
    wx.showModal({
      title: '清空消息',
      content: '确定清空所有消息吗？',
      confirmColor: '#e3504e',
      success: r => {
        if (!r.confirm) return;
        wx.setStorageSync('messages', []);
        this.setData({ list: [] });
      }
    });
  }
});
