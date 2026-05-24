const { SUBJECTS } = require('./utils/constants.js');
const ReportQueue = require('./utils/report-queue.js');
const Log = require('./utils/log.js');

// 环境配置：必须从 env.local.js 读（由 scripts/set-env.js 生成、git-ignored）。
// P0-7: 避免新人 clone 后默认连生产污染数据 — 缺则启动阻断。
let ENV_CFG = null;
try {
  ENV_CFG = require('./env.local.js');
} catch (e) {
  Log.error('[env] miniprogram/env.local.js 未生成，请运行：node scripts/set-env.js prod|staging|local');
  if (typeof wx !== 'undefined' && wx.showModal) {
    wx.showModal({
      title: '未配置环境',
      content: '请先运行：node scripts/set-env.js local（或 prod / staging）后重启开发者工具。',
      showCancel: false
    });
  }
  throw new Error('env.local.js missing - run scripts/set-env.js');
}
if (!ENV_CFG.envId && ENV_CFG.envType !== 'local') {
  Log.error('[env] envId 为空且非 local 环境，云能力不可用');
  throw new Error('envId empty - run scripts/set-env.js');
}

App({
  globalData: {
    version: '0.3.0',
    subjects: SUBJECTS,
    // 切环境改 scripts/set-env.js 后重跑
    env: ENV_CFG.envId,
    envType: ENV_CFG.envType,
    openid: '',
    cloudReady: false
  },
  onLaunch() {
    // J9: storage 架构迁移 (老用户升级不崩)
    try { require('./utils/migrate.js').runMigrations(); } catch (e) { Log.warn('[migrate] init failed', e); }
    // 性能埋点：dev/trial 版自动开启，release 自动 noop
    try { require('./utils/perf.js').install(); } catch (e) {}
    // 全局未捕获异常上报
    const { reportLocal } = require('./utils/error.js');
    wx.onError && wx.onError((err) => reportLocal('global', new Error(String(err))));
    wx.onUnhandledRejection && wx.onUnhandledRejection((e) => {
      Log.warn('unhandled', e.reason);
      reportLocal('unhandled', e.reason || e);
    });
    wx.onMemoryWarning && wx.onMemoryWarning(() => {
      Log.warn('mem warning');
      // 内存告警时主动清理图片缓存
      try {
        const Img = require('./utils/image-cache.js');
        Img.clearCache && Img.clearCache();
      } catch (e) {}
    });

    if (!wx.cloud) {
      Log.error('请使用 2.2.3 以上基础库以使用云能力');
      return;
    }
    const initOptions = { traceUser: true };
    if (this.globalData.env) {
      initOptions.env = this.globalData.env;
    } else {
      Log.warn('[云开发] env 为空（可能是 local 环境），将使用默认环境初始化。若后续云函数调用失败，请跑 scripts/set-env.js 切到 prod/staging。');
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
      fail: (e) => Log.warn('quickstart fail', e)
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
