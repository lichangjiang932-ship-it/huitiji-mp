const G = require('../../utils/grade-state.js');

Page({
  data: {
    grade: '不限年级',
    gradeLabel: '年级',
    subjects: [
      { key: 'chinese', name: '语文', iconText: '文', color: '#a78bfa' },
      { key: 'math',    name: '数学', iconText: '+', color: '#f59e0b' },
      { key: 'english', name: '英语', iconText: 'E', color: '#ec4899' },
      { key: 'physics', name: '物理', icon: 'atom',   color: '#3b82f6' },
      { key: 'chem',    name: '化学', icon: 'flask',  color: '#22c55e' },
      { key: 'bio',     name: '生物', icon: 'leaf',   color: '#a855f7' },
      { key: 'politics',name: '政治', icon: 'scale',  color: '#8b5cf6' },
      { key: 'history', name: '历史', icon: 'scroll', color: '#92400e' },
      { key: 'geo',     name: '地理', icon: 'globe',  color: '#16a34a' },
      { key: 'it',      name: '信息技术', icon: 'document', color: '#64748b' },
      { key: 'other',   name: '其他', icon: 'folder', color: '#94a3b8' }
    ]
  },
  onShow() {
    const grade = G.getGrade();
    this.setData({ grade, gradeLabel: G.shortLabel(grade) });
  },
  pickGrade() { this.setData({ gpVisible: true }); },
  onGradePick(e) {
    const v = e.detail.value;
    G.setGrade(v);
    this.setData({ grade: v, gradeLabel: G.shortLabel(v), gpVisible: false });
  },
  onGradeClose() { this.setData({ gpVisible: false }); },
  pickSubject(e) {
    const name = e.currentTarget.dataset.name;
    // 不再把 grade 拼到 url, subject-list 自己从 grade-state 读
    wx.navigateTo({ url: '/packageTool/subject-list/subject-list?type=wrong&subject=' + name });
  },
  goShoot() { wx.navigateTo({ url: '/pages/shoot/shoot?mode=wrong' }); }
});
