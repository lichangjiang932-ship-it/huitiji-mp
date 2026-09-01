// packageTool/paper-analysis · 单次试卷分析（按次付费 ¥20）
// 流程：买次数（vipOrder 真支付/mock）→ 拍/选整份试卷 → 上传 → aiAnalyzeWrong(op:paperDiagnose) → 逐题诊断报告。
// 计费与权益独立于 VIP：买一次 = users.paperAnalysisCredits +1；分析消耗 1 次（云端原子扣，失败退还）。
const C = require('../../utils/cloud.js');
const G = require('../../utils/grade-state.js');
const { friendly } = require('../../utils/err-msg.js');
const Log = require('../../utils/log.js');

const MAX_PAGES = 6;
// 支付成功但 confirm 没跑完时，重进页面静默补到账（confirm 幂等）——与 vip 页同款保险。
const PENDING_KEY = '__pa_pending_order';
const PENDING_TTL = 24 * 60 * 60 * 1000;

// 批次3-P1-11：AI 批改是最长的同步等待（6 张图 + 逐题批改，可接近 40s），
// 静态 showLoading 无从感知进展 → 改为页面内等待条 + 分阶段文案。
// 按次付费的一次性动作不提供取消（同步调用本就不可中止，取消会造成「次数扣没扣」的歧义；
// 失败路径云端已统一 refundCredit）。
const AI_WAIT_STAGES = {
  vision:   { text: '正在识别试卷 (1/2)…',      cap: 0.38 },
  solving:  { text: 'AI 正在逐题批改 (2/2)…',  cap: 0.88 },
  retrying: { text: '首次思考超时，降速重试中…', cap: 0.97 },
  done:     { text: '整理报告…',                cap: 1 }
};

Page({
  data: {
    loading: true,
    configured: false,    // 真支付已配置（否则走 mock 体验）
    priceText: '¥20',
    credits: 0,
    images: [],           // 本地临时图路径
    buying: false,
    analyzing: false,
    // 批次3-P1-11：AI 批改等待条（阶段文案 + 缓升进度）
    aiWaiting: { visible: false, text: '', percent: 0 },
    report: null
  },

  onShow() {
    this._recoverPending();
    this._loadInfo();
  },

  async _loadInfo() {
    try {
      const r = await C.call('vipOrder', { op: 'paperAnalysisInfo' });
      if (r && r.ok) {
        this.setData({
          configured: !!r.configured,
          priceText: r.priceText || '¥20',
          credits: r.credits || 0,
          loading: false
        });
        return;
      }
    } catch (e) { /* 离线/未登录：保持默认展示 */ }
    this.setData({ loading: false });
  },

  // 静默恢复上次未确认到账的订单（confirm 幂等，多试无害）
  async _recoverPending() {
    let rec = null;
    try { rec = wx.getStorageSync(PENDING_KEY); } catch (e) { /* 读不到当没有 */ }
    if (!rec || !rec.orderId) return;
    if (!rec.at || Date.now() - rec.at > PENDING_TTL) {
      try { wx.removeStorageSync(PENDING_KEY); } catch (e) { Log.warn('[paper-analysis] _recoverPending 失败', e); }
      return;
    }
    try {
      const r = await C.call('vipOrder', { op: 'confirm', orderId: rec.orderId });
      if (r && r.ok) {
        try { wx.removeStorageSync(PENDING_KEY); } catch (e) { Log.warn('[paper-analysis] _recoverPending 失败', e); }
        if (!r.alreadyPaid) wx.showToast({ title: '已恢复上次购买', icon: 'success' });
        this._loadInfo();
      } else if (r && (r.code === 'not_found' || r.code === 'permission_denied' || r.code === 'mock_disabled')) {
        try { wx.removeStorageSync(PENDING_KEY); } catch (e) { Log.warn('[paper-analysis] _recoverPending 失败', e); }
      }
    } catch (e) { /* 静默：恢复属尽力而为 */ }
  },

  // —— 选/拍试卷图 ——
  chooseImages() {
    const remain = MAX_PAGES - this.data.images.length;
    if (remain <= 0) { wx.showToast({ title: '最多 ' + MAX_PAGES + ' 张', icon: 'none' }); return; }
    wx.chooseMedia({
      count: remain,
      mediaType: ['image'],
      sourceType: ['album', 'camera'],
      sizeType: ['compressed'],
      success: (res) => {
        const paths = (res.tempFiles || []).map((f) => f.tempFilePath).filter(Boolean);
        this.setData({ images: this.data.images.concat(paths).slice(0, MAX_PAGES) });
      },
      fail: () => { /* 用户取消，忽略 */ }
    });
  },
  removeImage(e) {
    const i = e.currentTarget.dataset.i;
    const images = this.data.images.slice();
    images.splice(i, 1);
    this.setData({ images });
  },
  previewImage(e) {
    const i = e.currentTarget.dataset.i;
    wx.previewImage({ current: this.data.images[i], urls: this.data.images });
  },

  // —— 购买 1 次 ——
  async buy() {
    if (this.data.buying) return;
    this.setData({ buying: true });
    try {
      if (this.data.configured) await this._buyReal();
      else await this._buyTrial();
      wx.showToast({ title: '购买成功', icon: 'success' });
      await this._loadInfo();
    } catch (e) {
      wx.hideLoading();
      if (e && e._silent) return;  // not_paid：已提示，等推送/下次恢复
      const isCancel = this.data.configured && (e && (e.errCode === -2 || /cancel/i.test(e.errMsg || '')));
      if (isCancel) wx.showToast({ title: '已取消支付', icon: 'none' });
      else wx.showToast({ title: friendly(e) || '购买未完成，金额未扣', icon: 'none' });
    } finally {
      this.setData({ buying: false });
    }
  },

  // 真支付：wx.login → 建单拿签名 → wx.requestVirtualPayment → 云端查单确认
  async _buyReal() {
    if (!wx.canIUse('requestVirtualPayment')) {
      wx.showToast({ title: '微信版本过低，请升级后再试', icon: 'none' });
      throw { _silent: true };
    }
    wx.showLoading({ title: '创建订单...', mask: true });
    const login = await new Promise((res, rej) => wx.login({ success: res, fail: rej }));
    const r1 = await C.call('vipOrder', { op: 'create', productKind: 'paperAnalysis', loginCode: login.code });
    if (!r1 || !r1.ok || !r1.payParams) throw (r1 && r1.ok === false ? r1 : new Error((r1 && r1.msg) || '创建订单失败'));
    wx.hideLoading();

    await new Promise((res, rej) => {
      wx.requestVirtualPayment({
        mode: r1.payParams.mode,
        signData: r1.payParams.signData,   // 服务端原串，不可改
        paySig: r1.payParams.paySig,
        signature: r1.payParams.signature,
        success: (r) => {
          try { wx.setStorageSync(PENDING_KEY, { orderId: r1.orderId, at: Date.now() }); } catch (e) { Log.warn('[paper-analysis] 暂存待确认订单失败', e); }
          res(r);
        },
        fail: (err) => {
          try {
            const rec = wx.getStorageSync(PENDING_KEY);
            if (rec && rec.orderId === r1.orderId) wx.removeStorageSync(PENDING_KEY);
          } catch (e) { Log.warn('[paper-analysis] 清理待确认订单标记失败', e); }
          rej(err);
        }
      });
    });

    // 前端 success 不可信，云端查单验证后才发次数
    wx.showLoading({ title: '确认到账...', mask: true });
    const r2 = await C.call('vipOrder', { op: 'confirm', orderId: r1.orderId });
    wx.hideLoading();
    if (!r2 || !r2.ok) {
      if (r2 && r2.code === 'not_paid') { wx.showToast({ title: friendly(r2), icon: 'none' }); throw { _silent: true }; }
      throw (r2 || new Error('确认失败'));
    }
    try { wx.removeStorageSync(PENDING_KEY); } catch (e) { Log.warn('[paper-analysis] 清理待确认订单标记失败', e); }
  },

  // 体验版：mock confirm（云端 ALLOW_MOCK_CONFIRM 闸门控制）
  async _buyTrial() {
    wx.showLoading({ title: '处理中...', mask: true });
    const r1 = await C.call('vipOrder', { op: 'create', productKind: 'paperAnalysis' });
    if (!r1 || !r1.ok) throw (r1 || new Error('创建订单失败'));
    const r2 = await C.call('vipOrder', { op: 'confirm', orderId: r1.orderId });
    if (!r2 || !r2.ok) throw (r2 || new Error('购买失败'));
    wx.hideLoading();
  },

  // —— 开始分析 ——
  async analyze() {
    if (this.data.analyzing) return;
    if (!this.data.images.length) { wx.showToast({ title: '请先拍/选试卷图片', icon: 'none' }); return; }
    if (this.data.credits < 1) {
      wx.showModal({
        title: '需要 1 次分析次数',
        content: '你还没有可用次数，先购买（' + this.data.priceText + '）一次试卷分析吗？',
        confirmText: '去购买',
        success: (r) => { if (r.confirm) this.buy(); }
      });
      return;
    }
    this.setData({ analyzing: true, report: null });
    wx.showLoading({ title: '上传试卷...', mask: true });
    try {
      // 并行上传：云存储支持并发，6 张图从串行 10-15s 缩短到 2-3s
      const fileIDs = await Promise.all(
        this.data.images.map(img => C.uploadImage(img, 'paper-analysis'))
      );
      wx.hideLoading();
      this._startAiWait();
      const grade = (G.getGrade && G.getGrade()) || '';
      const r = await C.call('aiAnalyzeWrong', {
        op: 'paperDiagnose',
        fileIDs,
        userGrade: grade && grade !== '不限年级' ? grade : ''
      });
      this._stopAiWait();
      if (!r || !r.ok) {
        if (r && r.code === 'no_credit') {
          await this._loadInfo();
          wx.showModal({
            title: '次数不足',
            content: '本次分析需要 1 次次数，去购买（' + this.data.priceText + '）吗？',
            confirmText: '去购买',
            success: (x) => { if (x.confirm) this.buy(); }
          });
          return;
        }
        wx.showToast({ title: friendly(r) || '分析失败', icon: 'none' });
        return;
      }
      this.setData({ report: r.report });
      await this._loadInfo();
      wx.pageScrollTo({ scrollTop: 0, duration: 200 });
    } catch (e) {
      wx.hideLoading();
      this._stopAiWait();
      wx.showToast({ title: friendly(e) || '分析失败，请重试', icon: 'none' });
    } finally {
      this.setData({ analyzing: false });
    }
  },

  // 批次3-P1-11：AI 批改等待条。阶段文案由 AI_WAIT_STAGES 驱动，进度在阶段 cap 内每 600ms 缓升 2%，
  // 到达前不会显示 100%（paperDiagnose 是单次云调用，前端只有上传/批改两个真实阶段可分）。
  _startAiWait() {
    if (this._aiWaitTimer) { clearInterval(this._aiWaitTimer); this._aiWaitTimer = null; }
    const show = (stage) => {
      const conf = AI_WAIT_STAGES[stage] || AI_WAIT_STAGES.vision;
      this._aiWaitStage = stage;
      this.setData({ aiWaiting: { visible: true, text: conf.text, percent: Math.max(1, Math.round(conf.cap * 40)) } });
    };
    show('vision');
    this._aiWaitTimer = setInterval(() => {
      const cur = this.data.aiWaiting;
      if (!cur || !cur.visible) return;
      const conf = AI_WAIT_STAGES[this._aiWaitStage] || AI_WAIT_STAGES.vision;
      const next = Math.min((cur.percent || 0) + 2, Math.round(conf.cap * 100));
      if (next !== cur.percent) this.setData({ 'aiWaiting.percent': next });
    }, 600);
  },
  _stopAiWait() {
    if (this._aiWaitTimer) { clearInterval(this._aiWaitTimer); this._aiWaitTimer = null; }
    if (this.data.aiWaiting && this.data.aiWaiting.visible) {
      this.setData({ aiWaiting: { visible: false, text: '', percent: 0 } });
    }
  },

  reset() { this.setData({ report: null, images: [] }); },
  // 卸载兜底：清掉进度定时器，防止离开页面后 setData 打到已销毁实例
  onUnload() { this._stopAiWait(); },
  back() { wx.navigateBack({ fail: () => wx.switchTab({ url: '/pages/profile/profile', fail: () => {} }) }); }
});
