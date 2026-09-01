const Auth = require('../../utils/auth.js');
const ProfileSync = require('../../utils/profile-sync.js');
const VipCache = require('../../utils/vip-cache.js');
const Streak = require('../../utils/streak.js');
const R = require('../../utils/routes.js');
const Log = require('../../utils/log.js');

// 会员到期时间格式化：YYYY-MM-DD HH:mm（精确到分，满足「日期与时间」展示）
function fmtDateTime(v) {
  if (!v) return '';
  const d = new Date(v);
  if (isNaN(d.getTime())) return '';
  const p = (n) => (n < 10 ? '0' + n : '' + n);
  return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate()) +
         ' ' + p(d.getHours()) + ':' + p(d.getMinutes());
}

const FULL_MENU = [
  { key: 'paperAnalysis', label: '单次试卷分析' },
  { key: 'method',   label: '查看专属复习方法' },
  { key: 'service',  label: '联系客服' },
  { key: 'share',    label: '分享错题匠给朋友', _minorHide: true },
  { key: 'report',   label: '投诉举报' },
  { key: 'settings', label: '设置' },
  { key: 'tutorial', label: '使用教程' },
  { key: 'faq',      label: '常见问题' }
];

Page({
  data: {
    shareVisible: false,
    serviceVisible: false,
    user: {},
    loginFormVisible: false,
    tempAvatar: '',
    tempNickname: '',
    isMinor: false,
    menu: FULL_MENU,
    badges: [],          // 已获得的成就
    allBadges: [],       // 全部成就（含未解锁），供浮层展示
    totalBadges: 0,      // 成就总数
    achVisible: false,   // 成就浮层显隐
    vipCard: { state: 'none', desc: '解锁全部功能', cta: '立即开通' }  // VIP 卡片三态展示
  },
  onShow() {
    // P2-4: minor 过滤 share 菜单
    const ag = wx.getStorageSync('privacyAgreed') || {};
    const isMinor = ag.ageGroup === 'minor';
    const menu = isMinor ? FULL_MENU.filter(x => !x._minorHide) : FULL_MENU;
    // F4/F5: 立即用本地缓存，VipCache 后台 sync 完二次 setData
    const seq = (this._vipSeq = (this._vipSeq || 0) + 1);
    const user = VipCache.getVipQuick((freshUser) => {
      if (this._vipSeq === seq) this.setData({ user: freshUser, vipCard: this._buildVipCard(freshUser) });
    });
    this.setData({ user, isMinor, menu, vipCard: this._buildVipCard(user) });
    // ★ 成就：已获得 + 全部（含未解锁），供成就卡与浮层展示（本地 streak）
    try {
      const allBadges = Streak.getAllBadges();
      this.setData({
        badges: allBadges.filter(b => b.earned),
        allBadges,
        totalBadges: allBadges.length,
      });
    } catch (e) { Log.warn('[profile] _vipSeq 失败', e); }
  },
  // ★ 我的成就：点卡片打开浮层，展示全部成就与解锁条件
  openAchievements() {
    this.setData({ achVisible: true });
  },
  closeAchievements() {
    this.setData({ achVisible: false });
  },
  noop() {},
  // 一键登录:静默 wx.login 拿 openid，再切换到登录表单(内联,非弹窗)
  async quickLogin() {
    wx.showLoading({ title: '登录中', mask: true });
    try { await Auth.wxLogin(); } catch (e) { /* 不阻塞 */ }
    wx.hideLoading();
    this.setData({ loginFormVisible: true, tempAvatar: '', tempNickname: '' });
  },
  // 头像选择回调(微信原生选择器默认展示用户微信头像)
  onChooseAvatar(e) {
    const avatarUrl = (e && e.detail && e.detail.avatarUrl) || '';
    if (avatarUrl) this.setData({ tempAvatar: avatarUrl });
  },
  onNickname(e) {
    this.setData({ tempNickname: (e.detail && e.detail.value) || '' });
  },
  cancelLogin() {
    this.setData({ loginFormVisible: false, tempAvatar: '', tempNickname: '' });
  },
  async finishLogin() {
    const u = wx.getStorageSync('user') || {};
    const app = getApp();
    let oid = (app && app.globalData && app.globalData.openid) || u.openid || '';
    // P3: 云未起来时不再生伪 oid（避免数据被锁死在本地 + 跨设备丢失）
    // 改为提示重试，并允许临时本地登录态。local_ 前缀的 oid 严禁写云。
    if (!oid) {
      wx.showModal({
        title: '登录未完成',
        content: '未能获取微信授权，请检查网络后重试。如果重试仍失败，可以暂时以本地访客身份浏览，但不会上传任何数据。',
        confirmText: '重试',
        cancelText: '以访客身份浏览',
        success: async (r) => {
          if (r.confirm) {
            try { await Auth.wxLogin(); } catch (e) { Log.warn('[profile] 重新登录失败', e); }
            return;
          }
          // 访客身份：标记 visitor=true，oid 不写（为空串）
          const guest = Object.assign({}, wx.getStorageSync('user') || {}, {
            loggedIn: false,
            visitor: true,
            avatar: this.data.tempAvatar || '',
            nickname: this.data.tempNickname || '访客'
          });
          wx.setStorageSync('user', guest);
          this.setData({ user: guest, loginFormVisible: false, tempAvatar: '', tempNickname: '' });
          wx.showToast({ title: '以访客身份浏览', icon: 'none' });
        }
      });
      return;
    }
    let avatar = this.data.tempAvatar || u.avatar || '';
    let avatarUploadFailed = false;
    if (this.data.tempAvatar) {
      try {
        avatar = await ProfileSync.uploadAvatar(this.data.tempAvatar);
      } catch (e) {
        avatar = u.avatar || '';
        avatarUploadFailed = true;
      }
    }
    const merged = Object.assign({}, u, {
      loggedIn: true,
      visitor: false,
      avatar,
      nickname: this.data.tempNickname || u.nickname || '微信用户',
      openid: oid,
      // 已校验过 oid 存在（无 oid 走访客分支），不需要再用占位 ID。
      id: oid.slice(-6),
      region: u.region || '',
      bindWechat: true
    });
    wx.setStorageSync('user', merged);
    this.setData({
      user: merged,
      loginFormVisible: false,
      tempAvatar: '',
      tempNickname: ''
    });
    const syncResult = await ProfileSync.syncProfile(merged);
    const synced = syncResult && syncResult.ok;
    wx.showToast({
      title: avatarUploadFailed ? '登录成功，头像请重试' : (synced ? '登录成功' : '登录成功，资料稍后同步'),
      icon: synced && !avatarUploadFailed ? 'success' : 'none'
    });
  },
  editProfile() {
    if (!this.data.user.loggedIn) return;
    wx.navigateTo({ url: R.profileEdit() });
  },
  // VIP 卡片三态：会员（显到期时间）/ 试用中（剩 N 天）/ 未开通
  _buildVipCard(user) {
    const u = user || {};
    if (u.vip) {
      const t = fmtDateTime(u.vipExpireAt);
      return { state: 'vip', desc: t ? ('会员有效期至 ' + t) : '会员已开通', cta: '续费' };
    }
    const a = VipCache.getAccessQuick();
    if (a.trialActive && a.trialEndAt) {
      const left = Math.max(0, Math.ceil((a.trialEndAt - Date.now()) / 86400000));
      return { state: 'trial', desc: '试用中 · 剩 ' + left + ' 天', cta: '立即开通' };
    }
    return { state: 'none', desc: '解锁全部功能', cta: '立即开通' };
  },
  goVip() { wx.navigateTo({ url: R.vip() }); },
  tapMenu(e) {
    const k = e.currentTarget.dataset.k;
    if (k === 'settings') { wx.navigateTo({ url: R.settings() }); return; }
    if (k === 'share') {
      // P2-4: minor 拦截 share
      if (this.data.isMinor) { wx.showToast({ title: '未成年人账号已禁用分享', icon: 'none' }); return; }
      this.setData({ shareVisible: true }); return;
    }
    if (k === 'service')  { this.setData({ serviceVisible: true }); return; }
    if (k === 'report')   { wx.navigateTo({ url: R.report() }); return; }
    if (k === 'tutorial') { wx.navigateTo({ url: R.tutorial() }); return; }
    if (k === 'faq')      { wx.navigateTo({ url: R.faq() }); return; }
    if (k === 'method')   { wx.navigateTo({ url: R.method() }); return; }
    if (k === 'paperAnalysis') { wx.navigateTo({ url: R.paperAnalysis() }); return; }
  },
  closeShare() { this.setData({ shareVisible: false }); },
  closeService() { this.setData({ serviceVisible: false }); }
});
