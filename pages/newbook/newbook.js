const C = require('../../utils/cloud.js');

Page({
  data: {
    name: 'Buchao',
    trialLeft: 2,
    selectedSubjects: ['语文','数学','英语','物理'],
    subjectPool: ['语文','数学','英语','物理','化学','生物','政治','历史','地理','道德与法治','科学','信息技术','其他'],
    covers: [
      { id: 'beige',  cls: 'beige' },
      { id: 'green',  cls: 'green' },
      { id: 'pink',   cls: 'pink'  },
      { id: 'blue',   cls: 'blue'  }
    ],
    pickedCover: 'beige',
    saving: false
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
  async finish() {
    if (this.data.saving) return;
    this.setData({ saving: true });
    const book = {
      name: this.data.name || 'Buchao',
      cover: this.data.pickedCover,
      subjects: this.data.selectedSubjects,
      createdAt: new Date()
    };
    try {
      await C.ready();
      await C.call('bookOps', { op: 'add', name: book.name, cover: book.cover });
      wx.showToast({ title: '已创建' });
    } catch (e) {
      // 回退本地
      const books = wx.getStorageSync('books') || [];
      books.push({ _id: 'b' + Date.now(), ...book });
      wx.setStorageSync('books', books);
      wx.showToast({ title: '已创建（本地）', icon: 'none' });
    }
    setTimeout(() => wx.navigateBack(), 500);
  }
});
