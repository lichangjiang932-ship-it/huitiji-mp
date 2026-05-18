Page({
  data: {
    plans: [
      { id: 'month',  name: '月度会员', price: '29',  unit: '/ 月',  badge: '' },
      { id: 'year',   name: '年度会员', price: '198', unit: '/ 年',  badge: '推荐' },
      { id: 'forever',name: '永久会员', price: '598', unit: '/ 永久',badge: '' }
    ],
    rights: [
      '无限次错题拍照收集',
      '智能错题分类与归档',
      '一键组卷 PDF 导出',
      '专属复习方法推荐',
      '云端同步多设备共享'
    ],
    pickId: 'year'
  },
  pick(e) { this.setData({ pickId: e.currentTarget.dataset.id }); },
  pay() { wx.showToast({ title: 'A 档不接微信支付', icon: 'none' }); }
});
