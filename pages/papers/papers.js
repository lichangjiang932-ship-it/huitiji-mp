Page({
  data: {
    grade: '一年级下',
    subjects: [
      { key: 'chinese', name: '语文', icon: '文', color: '#a78bfa' },
      { key: 'math',    name: '数学', icon: '+', color: '#f59e0b' },
      { key: 'english', name: '英语', icon: 'E', color: '#ec4899' },
      { key: 'physics', name: '物理', icon: '⚛', color: '#3b82f6' },
      { key: 'chem',    name: '化学', icon: '🧪', color: '#22c55e' },
      { key: 'bio',     name: '生物', icon: '☘', color: '#a855f7' },
      { key: 'politics',name: '政治', icon: '⚖', color: '#8b5cf6' },
      { key: 'history', name: '历史', icon: '📜', color: '#92400e' },
      { key: 'geo',     name: '地理', icon: '🌐', color: '#16a34a' },
      { key: 'other',   name: '其他', icon: '📁', color: '#94a3b8' }
    ]
  },
  pickGrade() {
    const opts = ['一年级上','一年级下','二年级上','二年级下','三年级上','三年级下'];
    wx.showActionSheet({ itemList: opts, success: (r) => this.setData({ grade: opts[r.tapIndex] }) });
  },
  pickSubject(e) {
    const name = e.currentTarget.dataset.name;
    wx.navigateTo({ url: '/pages/subject-list/subject-list?type=paper&subject=' + name + '&grade=' + this.data.grade });
  },
  goShoot() { wx.navigateTo({ url: '/pages/shoot/shoot?mode=compose' }); }
});
