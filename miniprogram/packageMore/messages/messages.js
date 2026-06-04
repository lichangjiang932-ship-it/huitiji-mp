const C = require('../../utils/cloud.js');

Page({
  data: {
    tabs: ['全部', '系统', '互动'],
    activeTab: 0,
    rawList: [],   // 全量（未按 tab 过滤）
    list: []       // 当前 tab 过滤后的展示列表
  },
  async onShow() {
    // 云读成功 → 以云为准（为空则显示空列表，不再压本地 mock）。
    // 云调用异常 → 才走本地兑底（未入库/离线场景）。
    let list = null;
    let cloudOk = false;
    try {
      await C.ready();
      // 小程序端单次 .get() 上限 20，旧写法 limit(50).get() 会让消息最多显示 20 条；走 getAll 分页拉全。
      const rows = await C.getAll(C.db().collection('messages').orderBy('createdAt', 'desc'), 50);
      cloudOk = true;
      list = rows.map(x => ({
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
    this.setData({ rawList: list || [] }, () => this._applyTab());
  },
  // 按当前 tab 真过滤列表（全部 / 系统 / 互动），不只是改高亮
  _applyTab() {
    const tab = this.data.tabs[this.data.activeTab] || '全部';
    const raw = this.data.rawList || [];
    const list = tab === '全部' ? raw : raw.filter(x => (x.type || '系统') === tab);
    this.setData({ list });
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
  switchTab(e) {
    this.setData({ activeTab: parseInt(e.currentTarget.dataset.i) }, () => this._applyTab());
  },
  async read(e) {
    const id = e.currentTarget.dataset.id;
    const rawList = this.data.rawList.map(x => x.id === id ? { ...x, read: true } : x);
    this.setData({ rawList }, () => this._applyTab());
    wx.setStorageSync('messages', rawList);
    try { await C.call('markRead', { id }); } catch (e) {}
  },
  async markAllRead() {
    const rawList = this.data.rawList.map(x => ({ ...x, read: true }));
    this.setData({ rawList }, () => this._applyTab());
    wx.setStorageSync('messages', rawList);
    try { await C.call('markRead', { all: true }); } catch (e) {}
    wx.showToast({ title: '已全部标记已读' });
  },
  // 「清空全部」：云端无删除能力，改为全部标记已读并持久化到云端，
  // 避免只清本地导致重进消息又出现。
  clearAll() {
    wx.showModal({
      title: '清空消息',
      content: '将把所有消息标记为已读，确定吗？',
      confirmColor: '#e3504e',
      success: r => {
        if (!r.confirm) return;
        this.markAllRead();
      }
    });
  }
});
