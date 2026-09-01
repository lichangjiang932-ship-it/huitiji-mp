// packageMore/vip/vip.js · 会员开通页（真支付 / 体验版双链路）
// P1-B: PENDING_KEY 仅在支付 success 回调里落盘（取消/未付不落），避免重进页空打 confirm。
// P1-C: 「已取消支付」文案仅真支付路径生效，体验版失败走「开通失败，请重试」。
const C = require('../../utils/cloud.js');
const { friendly } = require('../../utils/err-msg.js');
const VipCache = require('../../utils/vip-cache.js');
const R = require('../../utils/routes.js');
const Log = require('../../utils/log.js');

// 价格/套餐单源在云端 vipOrder（op:'plans'）：configured=true 表示虚拟支付环境变量已配齐，
// 走 wx.requestVirtualPayment 真支付；否则回落体验版（mock confirm，免费开通）。
// 合规：展示金额 === signData.goodsPrice === 后台道具价格，三者都由服务端同一来源给出。
const FALLBACK_PLANS = [
  { id: 'month',  name: '月度 · 体验版', tag: '',   priceText: '' },
  { id: 'season', name: '季度 · 体验版', tag: '',   priceText: '' },
  { id: 'year',   name: '年度 · 体验版', tag: '推荐', priceText: '' }
];

// 168 → '168'；58 → '58'；9.333 → '9.3'（月均展示用，四舍五入到角）
function fmtYuanNum(yuan) {
  const r = Math.round(yuan * 10) / 10;
  return r % 1 === 0 ? String(Math.round(r)) : r.toFixed(1);
}

// codex-audit #7: 真支付订单本地持久化——「支付成功但 confirm 没跑完 / 查单短暂未同步」时，
// 重进页面可静默重试 confirm 补到账（微信发货推送之外的第三道保险）。
const PENDING_KEY = '__vip_pending_order';
const PENDING_TTL = 24 * 60 * 60 * 1000;

Page({
  data: {
    paying: false,
    configured: false,  // 真支付已配置（云端返回）
    sandbox: false,     // env=1 沙箱联调中（不真扣款，iOS 不支持）
    configHint: '',     // 未配置时的可视诊断（缺哪些环境变量 / 云函数过旧），配置好后永不出现
    plans: FALLBACK_PLANS,
    pickId: 'year',
    pickedPriceText: '',
    agreed: false,
    showLeaveModal: false,
    // 会员权益（主页权益区 + 离开挽留弹窗共用；icon 用全局已有线性图标类）
    rights: [
      { icon: 'camera',      name: '拍照收题' },
      { icon: 'flash',       name: 'AI 讲题' },
      { icon: 'crown',       name: 'AI 复习计划' },
      { icon: 'edit',        name: '快速记录' },
      { icon: 'paper-stack', name: '组卷导出' },
      { icon: 'chart',       name: '复习分析' }
    ]
  },

  onLoad() { this._loadPlans(); },
  onShow() { this._recoverPending(); },

  // 静默恢复上次未确认到账的订单：confirm 幂等，多试无害
  async _recoverPending() {
    let rec = null;
    try { rec = wx.getStorageSync(PENDING_KEY); } catch (e) { /* 读不到当没有 */ }
    if (!rec || !rec.orderId) return;
    if (!rec.at || Date.now() - rec.at > PENDING_TTL) {
      try { wx.removeStorageSync(PENDING_KEY); } catch (e) { Log.warn('[vip] _recoverPending 失败', e); }
      return;
    }
    try {
      const r = await C.call('vipOrder', { op: 'confirm', orderId: rec.orderId });
      if (r && r.ok) {
        try { wx.removeStorageSync(PENDING_KEY); } catch (e) { Log.warn('[vip] _recoverPending 失败', e); }
        VipCache.clearVipCache();
        if (!r.alreadyPaid) wx.showToast({ title: '已为你恢复上次购买', icon: 'success' });
      } else if (r && (r.code === 'not_found' || r.code === 'permission_denied' || r.code === 'mock_disabled')) {
        // 订单已不可恢复，清掉避免每次进页都打云
        try { wx.removeStorageSync(PENDING_KEY); } catch (e) { Log.warn('[vip] _recoverPending 失败', e); }
      }
      // not_paid / 网络失败：保留记录，下次 onShow 或发货推送继续兜底
    } catch (e) { /* 静默：恢复属尽力而为 */ }
  },

  async _loadPlans() {
    try {
      const r = await C.call('vipOrder', { op: 'plans' });
      // 排查「页面一直体验版」：原因直接上屏（configHint）+ 打日志。
      // ① r.ok 且 !configured → 云端明确说缺环境变量（missing 列表）
      // ② r.ok===false（未知 op）→ 云端 vipOrder 还是旧代码，需重新上传
      if (r && r.ok && !r.configured) {
        const miss = (r.missing || []).join('、');
        this.setData({ configHint: miss ? '支付未启用，云函数 vipOrder 缺环境变量：' + miss : '支付未启用：配置异常，请检查 vipOrder 环境变量' });
        Log.warn('[vip] 真支付未配置，缺环境变量:', miss || '(missing 为空)');
      } else if (r && r.ok === false) {
        this.setData({ configHint: '支付未启用：云端 vipOrder 版本过旧（无 plans 接口），请在开发者工具重新上传该云函数' });
        Log.warn('[vip] vipOrder 返回未知 op，需重新上传:', r.msg || '');
      }
      if (r && r.ok && Array.isArray(r.plans) && r.plans.length) {
        const plans = r.plans.map((p) => {
          const yuan = (p.priceFen || 0) / 100;
          const monthly = p.months && yuan ? yuan / p.months : 0;
          return {
            ...p,
            tag: p.id === 'year' ? '推荐' : '',
            priceNum: yuan ? fmtYuanNum(yuan) : '',
            monthlyText: monthly ? '月均 ¥' + fmtYuanNum(monthly) : ''
          };
        });
        this.setData({ plans, configured: !!r.configured, sandbox: r.env === 1 });
        if (r.configured) this.setData({ configHint: '' });
        this._syncPickedPrice();
      }
    } catch (e) { /* 拉不到套餐（离线等）保持体验版兜底，不上屏诊断 */ }
  },

  _syncPickedPrice() {
    const picked = this.data.plans.find((p) => p.id === this.data.pickId);
    this.setData({ pickedPriceText: (picked && picked.priceNum) ? '¥' + picked.priceNum : '' });
  },

  pick(e) {
    this.setData({ pickId: e.currentTarget.dataset.id });
    this._syncPickedPrice();
  },
  toggleAgree() { this.setData({ agreed: !this.data.agreed }); },
  goAgreement() { wx.navigateTo({ url: R.agreement('vip') }); },

  async pay() {
    if (this.data.paying) return;
    if (!this.data.agreed) { wx.showToast({ title: '请先同意会员服务协议', icon: 'none' }); return; }
    this.setData({ paying: true });
    try {
      if (this.data.configured) {
        await this._payReal();
      } else {
        await this._payTrial();
      }
    } catch (e) {
      wx.hideLoading();
      // P1-C: 「已取消支付」文案只在真支付路径（configured）生效。体验版没有真支付动作，
      // 链路偶发回带 cancel 字样（errCode -2 / errMsg 含 cancel）不代表用户取消支付，
      // 误显「已取消支付」会让体验版用户困惑——体验版失败一律走「开通失败，请重试」。
      const isCancel = this.data.configured &&
        (e && (e.errCode === -2 || /cancel/i.test(e.errMsg || '')));
      if (isCancel) {
        // 用户主动取消即放弃本单，清掉恢复记录（本单未付，无需 onShow 恢复）
        try { wx.removeStorageSync(PENDING_KEY); } catch (e2) { Log.warn('[vip] pay 失败', e2); }
        wx.showToast({ title: '已取消支付', icon: 'none' });
      } else if (!this.data.configured) {
        // 体验版失败：独立文案，不暴露支付/取消语义
        Log.warn('[vip] trial open failed, detail:', e);
        wx.showToast({ title: friendly(e) || '开通失败，请重试', icon: 'none' });
      } else {
        // 真支付非取消失败——排障：完整错误对象进控制台（toast 只给友好文案）
        Log.warn('[vip] pay failed, detail:', e);
        wx.showToast({ title: friendly(e) || '本次购买未完成，金额未扣', icon: 'none' });
      }
    } finally {
      this.setData({ paying: false });
    }
  },

  // —— 真支付：wx.login → 云端建单拿签名 → wx.requestVirtualPayment → 云端查单确认 ——
  async _payReal() {
    if (!wx.canIUse('requestVirtualPayment')) {
      wx.showToast({ title: '微信版本过低，请升级后再试', icon: 'none' });
      return;
    }
    wx.showLoading({ title: '创建订单...', mask: true });
    // 支付前取新 code（code2Session 一次性消耗；session_key 过期会报 -15007）
    const login = await new Promise((res, rej) => wx.login({ success: res, fail: rej }));
    const r1 = await C.call('vipOrder', { op: 'create', planId: this.data.pickId, loginCode: login.code });
    if (!r1 || !r1.ok || !r1.payParams) throw (r1 && r1.ok === false ? r1 : new Error((r1 && r1.msg) || '创建订单失败'));
    wx.hideLoading();

    await new Promise((res, rej) => {
      wx.requestVirtualPayment({
        mode: r1.payParams.mode,
        signData: r1.payParams.signData,   // 服务端 stringify 的原串，不可改动
        paySig: r1.payParams.paySig,
        signature: r1.payParams.signature,
        // P1-B: 订单号只在「支付成功」回调里落盘——此后 confirm 中断（杀进程/查单未同步）
        // 才由 onShow 静默恢复（confirm 幂等）。放在拉起支付前会把"用户取消/未付"的单也
        // 落盘，导致每次进页空打云函数 + loading 闪。
        success: (r) => {
          try { wx.setStorageSync(PENDING_KEY, { orderId: r1.orderId, at: Date.now() }); } catch (e) { Log.warn('[vip] 暂存待确认订单失败', e); }
          res(r);
        },
        // 支付失败/取消（含 errMsg 不含 cancel 的机型）：本单未付。仅当落盘记录正是本单时
        // 才清（本单 success 未触发故通常无记录，这里是兜底），不误删另一张确实已付、待
        // confirm 的旧单——保证「只有确实付了的单」会被恢复，又不破坏旧单的正常恢复。
        fail: (err) => {
          try {
            const rec = wx.getStorageSync(PENDING_KEY);
            if (rec && rec.orderId === r1.orderId) wx.removeStorageSync(PENDING_KEY);
          } catch (e) { Log.warn('[vip] 清理待确认订单标记失败', e); }
          rej(err);
        }
      });
    });

    // 前端 success 不可信，云端查单验证后才真正发权益；
    // 即使此步失败，微信发货推送 / 下次 confirm 也会补发。
    wx.showLoading({ title: '确认到账...', mask: true });
    const r2 = await C.call('vipOrder', { op: 'confirm', orderId: r1.orderId });
    wx.hideLoading();
    if (!r2 || !r2.ok) {
      if (r2 && r2.code === 'not_paid') {
        // 保留 PENDING_KEY：onShow 静默重试 / 微信发货推送会补到账
        wx.showToast({ title: friendly(r2), icon: 'none' });
        return;
      }
      throw (r2 || new Error('确认失败'));
    }
    try { wx.removeStorageSync(PENDING_KEY); } catch (e) { Log.warn('[vip] 清理待确认订单标记失败', e); }
    this._afterPaidOk(r2.expireAt);
  },

  // —— 体验版：保留 mock 流程（云端 ALLOW_MOCK_CONFIRM 闸门控制） ——
  async _payTrial() {
    wx.showLoading({ title: '开通中...', mask: true });
    // 1. 后端创建订单（防止前端直接篡改 VIP 状态）
    const r1 = await C.call('vipOrder', { op: 'create', planId: this.data.pickId });
    if (!r1 || !r1.ok) throw (r1 || new Error('创建订单失败'));
    // 2. mock 确认后，后端写入 users 档案
    const r2 = await C.call('vipOrder', { op: 'confirm', orderId: r1.orderId });
    if (!r2 || !r2.ok) throw (r2 || new Error('开通失败'));
    wx.hideLoading();
    this._afterPaidOk(r2.expireAt);
  },

  _afterPaidOk(expireAt) {
    // 同步本地缓存（兼容旧读取逻辑）
    const u = wx.getStorageSync('user') || {};
    u.vip = true;
    u.vipExpireAt = expireAt;
    wx.setStorageSync('user', u);
    // F5: 支付成功后立即清 VIP 缓存，下次 home/profile 刷新会重拉
    VipCache.clearVipCache();
    wx.redirectTo({ url: R.vipPrivilege() });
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
