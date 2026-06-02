const C = require('../../utils/cloud.js');
const { friendly } = require('../../utils/err-msg.js');
const VipCache = require('../../utils/vip-cache.js');

Page({
  data: {
    paying: false,
    // 体验版：仅保留套餐时长（用于后端写 vipExpireAt 计算），
    // 不再展示价格 / 原价 / 月均，避免被审核认定为虚假支付宣传。
    plans: [
      { id: 'eighteen', name: '1年半 · 体验版', tag: '推荐' },
      { id: 'year',     name: '1年 · 体验版',   tag: '' },
      { id: 'season',   name: '季度 · 体验版',  tag: '' }
    ],
    pickId: 'eighteen',
    payMethod: 'wechat', // wechat | alipay
    agreed: false,
    showLeaveModal: false,
    rights: [
      { icon: 'camera',      name: '错题收集' },
      { icon: 'edit',        name: '试题提取' },
      { icon: 'paper-stack', name: '组卷导出' },
      { icon: 'chart',       name: '复习分析' }
    ]
  },
  pick(e) { this.setData({ pickId: e.currentTarget.dataset.id }); },
  pickPay(e) { this.setData({ payMethod: e.currentTarget.dataset.m }); },
  toggleAgree() { this.setData({ agreed: !this.data.agreed }); },
  async pay() {
    if (this.data.paying) return;
    if (!this.data.agreed) { wx.showToast({ title: '请先同意会员服务协议', icon: 'none' }); return; }
    this.setData({ paying: true });
    wx.showLoading({ title: '支付中...', mask: true });
    try {
      // INTENTIONAL MOCK / 合规说明：当前为体验版，confirm 路径会一直白送 VIP；UI 已改为
      // 「体验版 · 免费开通」，不再展示价格/原价/限时立减，避免触发审核虚假支付定性。
      // 正式上架付费功能时，整个 mock confirm 分支必须替换为 wx.requestPayment(prepayId)
      // 真实支付凭证校验，并保证「展示金额 === 后端 prepay 金额 === 用户实际扣款」三者一致。
      // 1. 后端创建订单（防止前端直接篡改 VIP 状态）
      const r1 = await C.call('vipOrder', { op: 'create', planId: this.data.pickId });
      if (!r1 || !r1.ok) throw new Error(r1 && r1.msg);
      // 2. mock 支付成功后，后端确认订单并写入 users 档案
      const r2 = await C.call('vipOrder', { op: 'confirm', orderId: r1.orderId });
      if (!r2 || !r2.ok) throw new Error(r2 && r2.msg);
      wx.hideLoading();
      // 3. 同步本地缓存（兼容旧读取逻辑）
      const u = wx.getStorageSync('user') || {};
      u.vip = true;
      u.vipExpireAt = r2.expireAt;
      wx.setStorageSync('user', u);
      // F5: 支付成功后立即清 VIP 缓存，下次 home/profile 刷新会重拉
      VipCache.clearVipCache();
      wx.redirectTo({ url: '/packageMore/vip-privilege/vip-privilege' });
    } catch (e) {
      wx.hideLoading();
      wx.showToast({ title: friendly(e) || '本次购买未完成，金额未扣', icon: 'none' });
    } finally {
      this.setData({ paying: false });
    }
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
