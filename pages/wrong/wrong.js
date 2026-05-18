const app = getApp();
Page({
  data: {
    subjects: [],
    activeSubject: '语文',
    grade: '一年级上',
    source: '错题来源',
    time: '收集时间',
    practice: '练习次数',
    list: [],
    selectMode: false,
    selected: {}
  },
  onShow() {
    this.setData({
      subjects: app.globalData.subjects,
      list: wx.getStorageSync('wrongList') || []
    });
  },
  pickSubject(e) {
    this.setData({ activeSubject: e.currentTarget.dataset.s });
  },
  pickFilter(e) {
    const key = e.currentTarget.dataset.k;
    wx.showActionSheet({
      itemList: this.optionsFor(key),
      success: (r) => this.setData({ [key]: this.optionsFor(key)[r.tapIndex] })
    });
  },
  optionsFor(k) {
    return {
      grade: ['一年级上','一年级下','二年级上','二年级下','三年级上','三年级下'],
      source: ['错题来源','作业','考试','练习册'],
      time: ['收集时间','今日','本周','本月'],
      practice: ['练习次数','未练习','1次','2次以上']
    }[k] || [];
  },
  goShoot() { wx.showToast({ title: 'A 档暂未实现拍题', icon: 'none' }); },
  goCompose() {
    if (!this.data.list.length) {
      wx.showToast({ title: '还没有错题哦', icon: 'none' });
      return;
    }
    this.setData({ selectMode: !this.data.selectMode });
  },
  toggleItem(e) {
    if (!this.data.selectMode) return;
    const id = e.currentTarget.dataset.id;
    const sel = { ...this.data.selected };
    sel[id] = !sel[id];
    this.setData({ selected: sel });
  }
});
