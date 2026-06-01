const app = getApp();
const C = require('../../utils/cloud.js');
const ReportQueue = require('../../utils/report-queue.js');
const Log = require('../../utils/log.js');
const FF = require('../../utils/feature-flags.js');
const CONTACT = require('../../utils/contact.js');
Page({
  data: {
    user: {},
    cache: '0KB',
    version: '',
    debug: FF.debug,
    icp: '',
    // 默认 false：未经监护人单独勾选同意前，AI 授权按「已关闭」展示（与儿童隐私政策口径一致）
    aiConsent: false,
    serviceVisible: false
  },
  onShow() {
    const ag = wx.getStorageSync('privacyAgreed') || {};
    this.setData({
      user: wx.getStorageSync('user') || {},
      version: 'v' + app.globalData.version,
      cache: this.calcCache(),
      icp: CONTACT.ICP || '',
      aiConsent: ag.aiConsent === true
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
      wx.navigateTo({ url: '/packageHelp/agreement/agreement?type=' + k });
      return;
    }
    if (k === 'perm') { wx.openSetting(); return; }
    if (k === 'tutorial') { wx.navigateTo({ url: '/packageHelp/tutorial/tutorial' }); return; }
    if (k === 'faq') { wx.navigateTo({ url: '/packageHelp/faq/faq' }); return; }
    if (k === 'service') { this.setData({ serviceVisible: true }); return; }
    if (k === 'report') { wx.navigateTo({ url: '/packageHelp/report/report' }); return; }
    if (k === 'export') { this.exportWrongs(); return; }
    if (k === 'about') { this.showAbout(); return; }
    if (k === 'rate') { this.showRate(); return; }
    if (k === 'reopenHint') { this.reopenHint(); return; }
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
                Log.warn('云端注销失败', e);
                wx.hideLoading();
                wx.showModal({
                  title: '注销失败',
                  content: '请检查网络后重试。若多次失败请联系客服。',
                  showCancel: false,
                });
                return;
              }
              wx.hideLoading();
              wx.clearStorageSync();
              wx.reLaunch({ url: '/pages/splash/splash' });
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
        success: (r) => { if (r.confirm) { wx.clearStorageSync(); wx.reLaunch({ url: '/pages/splash/splash' }); } }
      });
      return;
    }
  },
  // P2-3: 移除长按 showPerf 入口（调试面板应走 debug 专用页，不从用户设置页诱发）

  // P0-4: 第三方 AI 授权切换（未成年人可随时撤回）
  toggleAiConsent() {
    const next = !this.data.aiConsent;
    const ag = wx.getStorageSync('privacyAgreed') || {};
    ag.aiConsent = next;
    wx.setStorageSync('privacyAgreed', ag);
    this.setData({ aiConsent: next });
    C.call('setProfile', { aiConsent: next }).catch(() => {/* 不阻断 UI */});
    wx.showToast({ title: next ? '已开启' : '已关闭', icon: 'none' });
  },

  // 导出错题（备份）：拉全部错题 → 生成可读文本 → 复制到剪贴板
  // audit4 P1-2: 剪贴板封顶 500 道。
  // 历史教训：原本拉 2000 道整文本扔 setClipboardData，每题 150~250 字符 ≈ 300~500KB；
  // 微信小程序在不少 Android ROM 上剪贴板会被静默截断（64~256KB 不等），
  // 用户粘到备忘录只剩前 N 道，文案却显示"已复制 2000 道"——撒谎且丢数据。
  // 现在仍允许从云端取最多 2000 道（保持数据完整性，未来可改 saveFile 走文件导出），
  // 但写入剪贴板前 slice(0, 500) 并在 modal 里明示截断与建议。
  async exportWrongs() {
    wx.showLoading({ title: '正在导出', mask: true });
    let wrongs = [];
    try {
      await C.ready();
      wrongs = await C.getAll(C.db().collection('wrongs').orderBy('createdAt', 'desc'), 2000);
    } catch (e) {
      // 离线降级：用本地缓存
      wrongs = wx.getStorageSync('wrongList') || [];
    }
    wx.hideLoading();
    if (!wrongs.length) {
      wx.showToast({ title: '还没有错题可导出', icon: 'none' });
      return;
    }
    const ExportWrongs = require('../../utils/export-wrongs.js');
    const CLIP_CAP = 500;
    const truncated = wrongs.length > CLIP_CAP;
    const copyList = truncated ? wrongs.slice(0, CLIP_CAP) : wrongs;
    wx.setClipboardData({
      data: ExportWrongs.buildText(copyList),
      success: () => wx.showModal({
        title: '导出成功',
        content: truncated
          ? `共有 ${wrongs.length} 道错题，为避免剪贴板被系统截断，仅复制最新 ${CLIP_CAP} 道。完整数据已在云端账号同步保留。`
          : `已复制 ${wrongs.length} 道错题到剪贴板，可粘贴到备忘录或文档里保存为备份。`,
        showCancel: false,
        confirmText: '我知道了'
      }),
      fail: () => wx.showToast({ title: '复制失败，请重试', icon: 'none' })
    });
  },

  // P4-3/D7: 重新打开首页「汇题辑能做什么」引导横幅
  reopenHint() {
    wx.removeStorageSync('homeHintDismissed');
    C.call('setProfile', { hintDismissed: false }).catch(() => {});
    wx.showToast({ title: '已重新显示，返回首页查看', icon: 'none' });
  },

  // 关于汇题辑：版本与版权信息
  showAbout() {
    const v = app.globalData.version;
    wx.showModal({
      title: '关于汇题辑',
      content: `版本：v${v}\n\n汇题辑是一款服务中小学生的错题收集与复习辅助工具，帮助你拍照建本、AI 讲解、个性化复习。\n\n© 2026 汇题辑`,
      showCancel: false,
      confirmText: '我知道了'
    });
  },

  // 给汇题辑评分：引导到微信"投诉"或"反馈"页（小程序无原生评分入口）
  showRate() {
    wx.showModal({
      title: '给汇题辑一个好评',
      content: '小程序暂无原生评分入口。喜欢汇题辑，可在微信中点右上角「···」→「转发给朋友」推荐给同学；遇到问题欢迎通过「联系客服」反馈。',
      confirmText: '联系客服',
      cancelText: '关闭',
      success: (r) => {
        if (r.confirm) this.setData({ serviceVisible: true });
      }
    });
  },

  closeService() { this.setData({ serviceVisible: false }); }

});
