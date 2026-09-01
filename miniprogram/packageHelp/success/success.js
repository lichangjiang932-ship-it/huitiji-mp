// success.js - 收录成功页 (\u4eff\u7ade\u54c1\u201c\u8bd5\u5377\u8be6\u60c5\u5f15\u5bfc\u5f0f\u201d)
// \u8def\u7531\u53c2\u6570: count / bookId / subject / grade
const R = require('../../utils/routes.js');

Page({
  data: {
    count: 1,
    bookId: 'all',
    subject: '',
    grade: '',
    paperId: '',
    canPrint: false,
    bookName: '\u9519\u9898\u672c'
  },
  onLoad(q) {
    const count = parseInt((q && q.count)) || 1;
    const bookId = (q && q.bookId) ? decodeURIComponent(q.bookId) : 'all';
    const subject = (q && q.subject) ? decodeURIComponent(q.subject) : '';
    const grade = (q && q.grade) ? decodeURIComponent(q.grade) : '';
    // M8: \u900f\u4f20 paperId \u7ed9\u6253\u5370\u9875\uff0c\u7f3a\u5931\u5219 print \u9875\u4f1a\u62c9\u4e0d\u5230\u8bd5\u5377\u800c\u62a5"\u8bd5\u5377\u4e0d\u5b58\u5728"
    const paperId = (q && q.paperId) ? decodeURIComponent(q.paperId) : '';
    // \u62fc\u4e2a\u4eff\u7ade\u54c1\u7684\u201c\u9886\u57df\u5e74\u7ea7\u9519\u9898\u8bd5\u5377\u201d\u6807\u9898
    const bookName = (subject || '') + (grade || '') + '\u9519\u9898\u8bd5\u5377';
    this.setData({ count, bookId, subject, grade, bookName, paperId, canPrint: !!paperId });
  },
  // \u8fdb\u8be5\u9519\u9898\u672c\u8be6\u60c5
  goBook() {
    const { bookId, bookName, subject } = this.data;
    const cover = bookId === 'all' ? 'beige' : 'green';
    wx.redirectTo({
      url: `/pages/book/book?id=${encodeURIComponent(bookId)}&name=${encodeURIComponent(bookName)}&cover=${cover}&subject=${encodeURIComponent(subject)}`
    });
  },
  goPrint() {
    let url = '/packageTool/print/print?count=' + this.data.count;
    if (this.data.paperId) url += '&paperId=' + encodeURIComponent(this.data.paperId);
    wx.redirectTo({ url });
  },
  goShoot() { wx.redirectTo({ url: R.shootWrong() }); },
  goHome() { wx.switchTab({ url: '/pages/home/home' }); },
  back() { wx.navigateBack(); }
});
