const app = getApp();
const C = require('../../utils/cloud.js');
const Perf = require('../../utils/perf.js');
const ReportQueue = require('../../utils/report-queue.js');
const Log = require('../../utils/log.js');
const FF = require('../../utils/feature-flags.js');
Page({
  data: {
    user: {},
    cache: '0KB',
    version: '',
    debug: FF.debug,
    aiConsent: true   // P0-4: 第三方 AI 授权开关
  },
  onShow() {
    const ag = wx.getStorageSync('privacyAgreed') || {};
    this.setData({
      user: wx.getStorageSync('user') || {},
      version: 'mp' + app.globalData.version,
      cache: this.calcCache(),
      aiConsent: ag.aiConsent !== false
    });
  },
  calcCache() {
    try {
      const info = wx.getStorageInfoSync();
      return (info.currentSize || 0) + 'KB';
    } catch (e) { return '0KB'; }
  },
  tap(e) {
    const k = e.currentTarget.dataset.k;
    const agreementMap = { privacy: 1, terms: 1, child: 1, info: 1, third: 1 };
    if (agreementMap[k]) {
      wx.navigateTo({ url: '/pages/agreement/agreement?type=' + k });
      return;
    }
    if (k === 'perm') { wx.openSetting(); return; }
    if (k === 'cancel') {
      wx.showModal({
        title: '注销账号',
        content: '注销后您的错题、错题本、试卷数据将被永久删除，且无法恢复。确定继续吗？',
        confirmText: '下一步', confirmColor: '#e3504e',
        success: (r) => {
          if (!r.confirm) return;
          wx.showModal({
            title: '最终确认',
            content: '请再次确认：注销后无法找回。',
            confirmText: '确认注销', confirmColor: '#e3504e',
            success: async (r2) => {
              if (!r2.confirm) return;
              wx.showLoading({ title: '注销中...', mask: true });
              try {
                await C.call('deleteAccount');
              } catch (e) {
                // 即使云端失败也继续清本地，保证用户能退出
                Log.warn('云端注销失败', e);
              }
              wx.hideLoading();
              wx.clearStorageSync();
              getApp().onLaunch();
              this.onShow();
              wx.showToast({ title: '账号已注销' });
            }
          });
        }
      });
      return;
    }
    if (k === 'clear') {
      wx.showModal({
        title: '清除缓存？',
        content: '仅清图片缓存，不影响错题数据',
        success: (r) => {
          if (!r.confirm) return;
          const Img = require('../../utils/image-cache.js');
          Img.clearCache();
          this.setData({ cache: this.calcCache() });
          wx.showToast({ title: '已清除' });
        }
      });
      return;
    }
    if (k === 'logout') {
      // J14: 检查本地是否有未同步数据
      const localWrong = (wx.getStorageSync('wrongList') || []).length;
      const pendingReports = ReportQueue.getQueue().length;
      const warn = (localWrong || pendingReports)
        ? `本地还有 ${localWrong} 道未同步错题 / ${pendingReports} 条未发送反馈。退出后永久丢失。`
        : '退出后本地缓存会被清除。';
      wx.showModal({
        title: '退出登录？',
        content: warn,
        confirmText: '确认退出',
        confirmColor: '#e3504e',
        success: (r) => { if (r.confirm) { wx.clearStorageSync(); app.onLaunch(); this.onShow(); wx.showToast({ title: '已退出' }); } }
      });
      return;
    }
  },
  // dev 工具：长按版本号 1.5s 弹 perf 报表（仅 debug 模式下生效）
  showPerf() {
    if (!FF.debug) return; // 4.7：默认关闭，避免用户误触
    const r = Perf.report();
    if (!r.length) { wx.showToast({ title: '暂无 perf 数据', icon: 'none' }); return; }
    const lines = r.slice(0, 12).map(x => `${x.key}\nn=${x.count} avg=${x.avg}ms max=${x.max} p95=${x.p95}`).join('\n\n');
    wx.showModal({
      title: 'Perf Top12',
      content: lines.slice(0, 800),
      confirmText: '清空',
      cancelText: '关闭',
      success(m) { if (m.confirm) { Perf.clear(); wx.showToast({ title: '已清空' }); } }
    });
    console.table(r); // debug 面板专用，保留 console.table
  },

  // P0-4: 第三方 AI 授权切换（未成年人可随时撤回）
  toggleAiConsent() {
    const next = !this.data.aiConsent;
    const ag = wx.getStorageSync('privacyAgreed') || {};
    ag.aiConsent = next;
    wx.setStorageSync('privacyAgreed', ag);
    this.setData({ aiConsent: next });
    C.call('setProfile', { aiConsent: next }).catch(() => {/* 不阻断 UI */});
    wx.showToast({ title: next ? '已开启' : '已关闭', icon: 'none' });
  }

});
