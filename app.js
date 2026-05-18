App({
  globalData: {
    version: '0.2.0-B',
    subjects: ['语文','数学','英语','物理','化学','生物'],
    env: '__ENV_ID__',
    openid: '',
    cloudReady: false
  },
  onLaunch() {
    // 全局未捕获异常上报
    wx.onError && wx.onError((err) => {
      const list = wx.getStorageSync('__err_log') || [];
      list.unshift({ where: 'global', msg: String(err).slice(0, 200), at: new Date().toLocaleString() });
      wx.setStorageSync('__err_log', list.slice(0, 50));
    });
    wx.onUnhandledRejection && wx.onUnhandledRejection((e) => {
      console.warn('unhandled', e.reason);
    });
    wx.onMemoryWarning && wx.onMemoryWarning(() => {
      console.warn('mem warning');
    });

    if (!wx.cloud) {
      console.error('请使用 2.2.3 以上基础库以使用云能力');
      return;
    }
    if (!this.globalData.env || this.globalData.env === '__ENV_ID__') {
      console.warn('[云开发] 未配置环境ID，已跳过云能力初始化。请按 CLOUD_SETUP.md 在 app.js 把 env 改成你自己的环境ID（形如 cloud1-xxxxxxx）。');
      // 本地兜底建一个用户档案
      const u = wx.getStorageSync('user') || {};
      wx.setStorageSync('user', {
        nickname: u.nickname || '布抄秘密基地',
        id: u.id || '131680',
        region: u.region || '河南',
        vip: u.vip || false,
        bindPhone: u.bindPhone || false,
        bindWechat: true
      });
      return;
    }
    wx.cloud.init({
      env: this.globalData.env,
      traceUser: true
    });
    this.globalData.cloudReady = true;

    // 拉 openid（可选，做用户区分用）
    wx.cloud.callFunction({
      name: 'quickstart',
      success: (r) => {
        this.globalData.openid = r.result && r.result.openid || '';
        // 兜底建一个用户档案，本地缓存一份
        const u = wx.getStorageSync('user') || {};
        wx.setStorageSync('user', {
          nickname: u.nickname || '布抄秘密基地',
          id: (this.globalData.openid || '').slice(-6) || '131680',
          region: u.region || '河南',
          vip: u.vip || false,
          bindPhone: u.bindPhone || false,
          bindWechat: true
        });
      },
      fail: (e) => console.warn('quickstart fail', e)
    });
  }
});
