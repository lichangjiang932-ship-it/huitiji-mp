Page({
  data: {
    plans: [
      { id: 'half',    name: '1年半会员', price: '138', monthly: '7.7', tag: '新人专享', original: '258' },
      { id: 'year',    name: '1年会员',   price: '168', monthly: '14',  tag: '推荐',     original: '288' },
      { id: 'season',  name: '季度会员',  price: '58',  monthly: '19',  tag: '',         original: '98'  }
    ],
    pickId: 'half',
    payMethod: 'wechat', // wechat | alipay
    agreed: false,
    showLeaveModal: false,
    rights: [
      { icon: '📷', name: '错题收集' },
      { icon: '✎',  name: '试卷擦除' },
      { icon: '⊟',  name: '组卷导出' },
      { icon: '📊', name: '复习分析' }
    ]
  },
  pick(e) { this.setData({ pickId: e.currentTarget.dataset.id }); },
  pickPay(e) { this.setData({ payMethod: e.currentTarget.dataset.m }); },
  toggleAgree() { this.setData({ agreed: !this.data.agreed }); },
  pay() {
    if (!this.data.agreed) { wx.showToast({ title: '请先同意会员服务协议', icon: 'none' }); return; }
    wx.showToast({ title: 'A 档不接微信支付', icon: 'none' });
  },
  back() {
    this.setData({ showLeaveModal: true });
  },
  stay() { this.setData({ showLeaveModal: false }); },
  leave() {
    this.setData({ showLeaveModal: false });
    wx.navigateBack();
  }
});
