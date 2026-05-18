const C = require('../../utils/cloud.js');
Page({
  data: {
    id: '',
    item: null,
    showAnswer: false,
    practiced: 0
  },
  async onLoad(q) {
    if (!q || !q.id) return;
    this.setData({ id: q.id });
    await C.ready();
    try {
      const r = await C.db().collection('wrongs').doc(q.id).get();
      this.setData({ item: r.data, practiced: r.data.practiced || 0 });
    } catch (e) {
      const local = (wx.getStorageSync('wrongList') || []).find(x => (x._id||x.id) === q.id);
      this.setData({ item: local });
    }
  },
  back() { wx.navigateBack(); },
  toggleAns() { this.setData({ showAnswer: !this.data.showAnswer }); },
  practice() {
    this.setData({ practiced: this.data.practiced + 1 });
    wx.showToast({ title: '已记录 +1' });
  },
  remove() {
    wx.showModal({
      title: '删除错题',
      content: '确定删除这道错题吗？',
      success: async (r) => {
        if (!r.confirm) return;
        try {
          await C.db().collection('wrongs').doc(this.data.id).remove();
        } catch (e) {
          const list = (wx.getStorageSync('wrongList') || []).filter(x => (x._id||x.id) !== this.data.id);
          wx.setStorageSync('wrongList', list);
        }
        wx.navigateBack();
      }
    });
  }
});
