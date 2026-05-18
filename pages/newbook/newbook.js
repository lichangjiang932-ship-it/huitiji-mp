const app = getApp();
Page({
  data: {
    name: 'Buchao',
    trialLeft: 2,
    selectedSubjects: ['语文','数学','英语','物理'],
    subjectPool: ['语文','数学','英语','物理','化学','生物','政治','历史','地理','其他'],
    covers: [
      { id: 'beige',  label: '米黄', cls: 'beige' },
      { id: 'green',  label: '青绿', cls: 'green' },
      { id: 'pink',   label: '樱粉', cls: 'pink' },
      { id: 'blue',   label: '雾蓝', cls: 'blue' }
    ],
    pickedCover: 'beige'
  },
  back() { wx.navigateBack(); },
  close() { wx.navigateBack(); },
  onName(e) { this.setData({ name: e.detail.value }); },
  addSubject() {
    const remaining = this.data.subjectPool.filter(s => !this.data.selectedSubjects.includes(s));
    if (!remaining.length) { wx.showToast({ title: '已全部添加', icon: 'none' }); return; }
    wx.showActionSheet({
      itemList: remaining,
      success: (r) => this.setData({ selectedSubjects: [...this.data.selectedSubjects, remaining[r.tapIndex]] })
    });
  },
  pickCover(e) { this.setData({ pickedCover: e.currentTarget.dataset.id }); },
  finish() {
    const books = wx.getStorageSync('books') || [];
    books.push({
      id: 'b' + Date.now(),
      name: this.data.name,
      cover: this.data.pickedCover,
      subjects: this.data.selectedSubjects
    });
    wx.setStorageSync('books', books);
    wx.showToast({ title: '已创建' });
    setTimeout(() => wx.navigateBack(), 600);
  }
});
