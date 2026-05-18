const C = require('../../utils/cloud.js');
Page({
  data: {
    subject: '',
    type: 'paper',  // paper | wrong
    grade: '一年级上',
    list: [],
    loading: true
  },
  async onLoad(q) {
    if (q) {
      this.setData({
        subject: q.subject || '语文',
        type: q.type || 'paper',
        grade: q.grade || '一年级上'
      });
    }
    wx.setNavigationBarTitle({ title: this.data.subject });
    await this.refresh();
  },
  async refresh() {
    this.setData({ loading: true });
    await C.ready();
    try {
      const col = this.data.type === 'paper' ? 'papers' : 'wrongs';
      const r = await C.db().collection(col).where({ subject: this.data.subject }).orderBy('createdAt','desc').limit(50).get();
      this.setData({ list: r.data, loading: false });
    } catch (e) {
      const local = this.data.type === 'paper'
        ? (wx.getStorageSync('paperList') || [])
        : (wx.getStorageSync('wrongList') || []).filter(x => x.subject === this.data.subject);
      this.setData({ list: local, loading: false });
    }
  },
  back() { wx.navigateBack(); },
  pickGrade() {
    const opts = ['一年级上','一年级下','二年级上','二年级下','三年级上','三年级下'];
    wx.showActionSheet({
      itemList: opts,
      success: r => { this.setData({ grade: opts[r.tapIndex] }); this.refresh(); }
    });
  },
  goShoot() { wx.navigateTo({ url: '/pages/shoot/shoot' }); },
  open(e) {
    const id = e.currentTarget.dataset.id;
    wx.navigateTo({ url: '/pages/detail/detail?id=' + id });
  }
});
