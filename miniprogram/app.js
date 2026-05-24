const { SUBJECTS } = require('./utils/constants.js');
const ReportQueue = require('./utils/report-queue.js');
App({
  globalData: {
    version: '0.3.0',
    subjects: SUBJECTS,
    // 切环境只改这里。其他文件都走 app.globalData.env 或 cloud.DYNAMIC_CURRENT_ENV
    env: 'cloud1-7g56gaj702c99bfd',
    openid: '',
    cloudReady: false
  },
  onLaunch() {
    // J9: storage 架构迁移 (老用户升级不崩)
    try { require('./utils/migrate.js').runMigrations(); } catch (e) { console.warn('[migrate] init failed', e); }
    // 性能埋点：dev/trial 版自动开启，release 自动 noop
    try { require('./utils/perf.js').install(); } catch (e) {}
    // 全局未捕获异常上报
    const { reportLocal } = require('./utils/error.js');
    wx.onError && wx.onError((err) => reportLocal('global', new Error(String(err))));
    wx.onUnhandledRejection && wx.onUnhandledRejection((e) => {
      console.warn('unhandled', e.reason);
      reportLocal('unhandled', e.reason || e);
    });
    wx.onMemoryWarning && wx.onMemoryWarning(() => {
      console.warn('mem warning');
      // 内存告警时主动清理图片缓存
      try {
        const Img = require('./utils/image-cache.js');
        Img.clearCache && Img.clearCache();
      } catch (e) {}
    });

    if (!wx.cloud) {
      console.error('请使用 2.2.3 以上基础库以使用云能力');
      return;
    }
    const initOptions = { traceUser: true };
    if (this.globalData.env && this.globalData.env !== '__ENV_ID__') {
      initOptions.env = this.globalData.env;
    } else {
      console.warn('[云开发] 未配置环境ID，将尝试使用默认环境初始化。若后续云函数调用失败，再补充 envId。');
    }
    wx.cloud.init(initOptions);
    this.globalData.cloudReady = true;

    // 拉 openid（可选，做用户区分用）
    wx.cloud.callFunction({
      name: 'quickstart',
      success: (r) => {
        this.globalData.openid = r.result && r.result.openid || '';
        // 兜底建一个用户档案，本地缓存一份
        const u = wx.getStorageSync('user') || {};
        const merged = {
          ...u,
          nickname: u.nickname || '汇题辑秘密基地',
          id: (this.globalData.openid || '').slice(-6) || '131680',
          region: u.region || '河南',
          vip: u.vip || false,
          bindPhone: u.bindPhone || false,
          bindWechat: true
        };
        wx.setStorageSync('user', merged);
        // 静默同步云端 VIP 状态（防止本地篡改）
        wx.cloud.callFunction({
          name: 'vipOrder',
          data: { op: 'status' },
          success: (vr) => {
            if (vr.result && vr.result.ok && vr.result.vip) {
              merged.vip = true;
              if (vr.result.expireAt) merged.vipExpireAt = vr.result.expireAt;
              wx.setStorageSync('user', merged);
            }
          },
          fail: () => {}
        });
      },
      fail: (e) => console.warn('quickstart fail', e)
    });

    // G5: 离线举报队列后台重传（每次启动尝试一次）
    setTimeout(() => this.flushPendingReports(), 3000);
  },

  async flushPendingReports() {
    const queue = ReportQueue.getQueue();
    if (!queue.length || !this.globalData.cloudReady) return;
    const db = wx.cloud.database();
    const remain = [];
    for (const item of queue) {
      try {
        await db.collection('reports').add({
          data: {
            reason: item.reason, desc: item.desc,
            imageCount: item.imageCount || 0,
            createdAt: item.createdAt,
            offlineSubmit: true,
            serverAt: db.serverDate()
          }
        });
      } catch (e) {
        remain.push(item);
      }
    }
    ReportQueue.setQueue(remain);
  }
});
