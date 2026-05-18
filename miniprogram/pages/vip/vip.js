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
      { icon: 'camera',      name: '错题收集' },
      { icon: 'edit',        name: '试卷擦除' },
      { icon: 'paper-stack', name: '组卷导出' },
      { icon: 'chart',       name: '复习分析' }
    ]
  },
  pick(e) { this.setData({ pickId: e.currentTarget.dataset.id }); },
  pickPay(e) { this.setData({ payMethod: e.currentTarget.dataset.m }); },
  toggleAgree() { this.setData({ agreed: !this.data.agreed }); },
  pay() {
    if (!this.data.agreed) { wx.showToast({ title: '请先同意会员服务协议', icon: 'none' }); return; }
    // 模拟支付成功 → 设 vip 标志 + 跳特权页
    wx.showLoading({ title: '支付中...' });
    setTimeout(() => {
      wx.hideLoading();
      const u = wx.getStorageSync('user') || {};
      u.vip = true;
      const exp = new Date();
      const plan = this.data.pickId;
      if (plan === 'half') exp.setMonth(exp.getMonth() + 18);
      else if (plan === 'year') exp.setFullYear(exp.getFullYear() + 1);
      else exp.setMonth(exp.getMonth() + 3);
      u.vipExpireAt = exp.toISOString().slice(0, 10);
      wx.setStorageSync('user', u);
      wx.redirectTo({ url: '/pages/vip-privilege/vip-privilege' });
    }, 1200);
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
