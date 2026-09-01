const { SUBJECTS } = require('./utils/constants.js');
const ReportQueue = require('./utils/report-queue.js');
const Log = require('./utils/log.js');
const { pMap } = require('./utils/p-map.js');
const CONTACT = require('./utils/contact.js');

// 环境配置：优先从 env.local.js 读（由 scripts/set-env.js 生成、git-ignored）。
// P0-7: 避免新人 clone 后默认连生产污染数据 — 缺则兜底为 local 环境。
let ENV_CFG = null;
try {
  ENV_CFG = require('./env.local.js');
} catch (e) {
  Log.warn('[env] miniprogram/env.local.js 未生成，已自动兜底为 local 环境。如需连接云端请运行：node scripts/set-env.js prod|staging');
  ENV_CFG = { envType: 'local', envId: '' };
}
if (!ENV_CFG.envId && ENV_CFG.envType !== 'local') {
  Log.error('[env] envId 为空且非 local 环境，云能力不可用');
  throw new Error('envId empty - run scripts/set-env.js');
}

App({
  globalData: {
    // 版本号：优先从 env.local.js 读取（由 scripts/set-env.js 从 package.json 自动注入），
    // 兜底为硬编码值（env.local.js 不存在时，如首次 clone 未跑 set-env）。发版只需改 package.json，
    // 重跑 set-env 即同步，不再需要手动改这里。
    version: (ENV_CFG && ENV_CFG.version) || '2.0.0',
    subjects: SUBJECTS,
    // 切环境改 scripts/set-env.js 后重跑
    env: ENV_CFG.envId,
    envType: ENV_CFG.envType,
    openid: '',
    cloudReady: false,
    // C: 隐私同意闸门状态。onLaunch 从 storage 读 privacyAgreed 是否匹配当前 POLICY_VERSION。
    privacyAgreed: false,
    // C: 云能力开门 Promise（防并发初始化），仅在用户同意协议后赋值。
    _cloudEnablePromise: null
  },
  onLaunch() {
    // J9: storage 架构迁移 (老用户升级不崩)
    try { require('./utils/migrate.js').runMigrations(); } catch (e) { Log.warn('[migrate] init failed', e); }
    // 性能埋点：dev/trial 版自动开启，release 自动 noop
    try { require('./utils/perf.js').install(); } catch (e) { Log.warn('[perf] install failed', e); }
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
      } catch (e) { Log.warn('[img] clearCache on memory warning failed', e); }
    });

    // 启动时图片缓存配额巡检：清掉过期条目及其磁盘文件。
    // USER_DATA_PATH 有配额上限，写满后 downloadFile / 草稿保存会全部失败，
    // 而淘汰只删内存映射的旧实现会让文件永远留在盘上（见 image-cache.js 注释）。
    try {
      const dropped = require('./utils/image-cache.js').sweep();
      if (dropped) Log.info('[img] 启动巡检清理缓存条目', dropped);
    } catch (e) { Log.warn('[img] sweep failed', e); }

    // C: 隐私同意闸门——未同意当前版本协议前，不初始化云 SDK、不拉档案、不重传反馈。
    //    wx.cloud.init 推迟到 enableCloudAfterPrivacy（用户同意后由本方法或 privacy-modal 触发）。
    this.globalData.privacyAgreed = this._readPrivacyAgreed();
    if (this.globalData.privacyAgreed) {
      this.enableCloudAfterPrivacy().catch((e) => Log.warn('[cloud] enable after privacy failed', e));
    }
  },

  // C: 读 storage 判断是否已同意当前 POLICY_VERSION 隐私协议
  _readPrivacyAgreed() {
    try {
      const ag = wx.getStorageSync('privacyAgreed');
      const storedVersion = ag && (ag.policyVersion || ag.v) || 0;
      return !!(ag && ag.v && storedVersion >= CONTACT.POLICY_VERSION);
    } catch (e) {
      // 读不到 storage 视为未同意（fail-closed：宁可再弹一次协议，也不误开云能力）
      Log.warn('[privacy] 读取同意状态失败，按未同意处理', e);
      return false;
    }
  },

  // 当前隐私协议是唯一云能力闸门。重复调用复用同一 Promise，避免并发初始化 SDK / 会话。
  // 首页 privacy-modal 同意后 / onLaunch 检测到已同意时调用，做 wx.cloud.init + 会话拉起 + 离线重传。
  async enableCloudAfterPrivacy() {
    if (!this._readPrivacyAgreed()) {
      this.globalData.privacyAgreed = false;
      return false;
    }
    this.globalData.privacyAgreed = true;
    if (this.globalData._cloudEnablePromise) return this.globalData._cloudEnablePromise;

    this.globalData._cloudEnablePromise = (async () => {
      if (!wx.cloud) {
        Log.error('请使用 2.2.3 以上基础库以使用云能力');
        return false;
      }
      if (!this.globalData.cloudReady) {
        const initOptions = { traceUser: true };
        if (this.globalData.env) {
          initOptions.env = this.globalData.env;
        } else {
          Log.warn('[云开发] env 为空（可能是 local 环境），将使用默认环境初始化。若后续云函数调用失败，请跑 scripts/set-env.js 切到 prod/staging。');
        }
        wx.cloud.init(initOptions);
        this.globalData.cloudReady = true;
      }
      await this._initSession();
      // G5: 离线举报队列仅在用户同意协议后后台重传。
      setTimeout(() => this.flushPendingReports(), 3000);
      return true;
    })();

    try {
      return await this.globalData._cloudEnablePromise;
    } catch (e) {
      this.globalData._cloudEnablePromise = null;
      throw e;
    }
  },

  // 登录态初始化：quickstart 拿 openid → 兜底建用户档案 → 静默同步云端 VIP。
  // 用 async/await 平铺原来的两层嵌套回调，任一步抛错都被收口在本方法内。
  async _initSession() {
    if (!this.globalData.privacyAgreed || !this.globalData.cloudReady) return;
    try {
      const r = await wx.cloud.callFunction({ name: 'quickstart' });
      this.globalData.openid = (r.result && r.result.openid) || '';
      // 2026-06-01: 云端 streak 大并集合并到本地（换手机也能恢复连续打卡 / 成就）
      if (r.result && r.result.streak) {
        try { require('./utils/streak.js').mergeFromCloud(r.result.streak); } catch (e) { Log.warn('[app] openid 失败', e); }
      }
      // 2026-06-12: quickstart 下发的访问态（VIP/3 天试用）灌入 vip-cache，
      // 启动即有 allowed 判定，功能入口拦截（utils/access.js）不用再等一次 status 往返
      if (r.result && r.result.access) {
        try { require('./utils/vip-cache.js').primeFromQuickstart(r.result.access); } catch (e) { Log.warn('[app] openid 失败', e); }
      }
      // 兜底建一个用户档案，本地缓存一份
      const u = wx.getStorageSync('user') || {};
      // openid 还没到时不写死 id 占位；migrate v2 把 region 默认 '河南' 清掉，这里也不要再写回。
      const merged = {
        ...u,
        nickname: u.nickname || '错题匠秘密基地',
        id: (this.globalData.openid || '').slice(-6) || u.id || '',
        region: u.region || '',
        vip: u.vip || false,
        bindPhone: u.bindPhone || false,
        bindWechat: true
      };
      wx.setStorageSync('user', merged);
      // 本地资料编辑失败时会留待同步补丁；拿到 openid 后先补发，再拉云端档案。
      try { await require('./utils/profile-sync.js').flushPendingPatch(); } catch (e) { Log.warn('[app] id 失败', e); }
      // users 是仅云函数可读；通过 setProfile 的白名单投影恢复资料。
      try { await this._mergeCloudProfile(merged); } catch (e) { Log.warn('[app] id 失败', e); }
      // 静默同步云端 VIP 状态（防止本地篡改）。非关键，失败忽略。
      try {
        const vr = await wx.cloud.callFunction({ name: 'vipOrder', data: { op: 'status' } });
        if (vr.result && vr.result.ok && vr.result.vip) {
          merged.vip = true;
          if (vr.result.expireAt) merged.vipExpireAt = vr.result.expireAt;
          wx.setStorageSync('user', merged);
        }
      } catch (e) { /* VIP 状态非关键路径，离线/失败不阻断 */ }
    } catch (e) {
      Log.warn('quickstart fail', e);
    }
  },

  // 拉云端安全资料投影（studentGrade/avatar/nickname/region/gender/school），
  // 云端有值时覆盖本地，实现换设备资料恢复。studentGrade 还要同步全局年级源。
  async _mergeCloudProfile(localUser) {
    const openid = this.globalData.openid || '';
    if (!openid) return;
    const r = await wx.cloud.callFunction({ name: 'setProfile', data: { op: 'get' } });
    const result = r && r.result;
    const cu = result && result.ok && result.profile;
    if (!cu) return;
    const merged = { ...(wx.getStorageSync('user') || localUser) };
    let changed = false;
    ['avatar', 'nickname', 'region', 'gender', 'studentGrade', 'school'].forEach(k => {
      if (Object.prototype.hasOwnProperty.call(cu, k) && typeof cu[k] === 'string' && merged[k] !== cu[k]) {
        merged[k] = cu[k];
        changed = true;
      }
    });
    if (changed) wx.setStorageSync('user', merged);
    // 云端年级回灌到全局年级源，让各页 onShow 跟上
    if (Object.prototype.hasOwnProperty.call(cu, 'studentGrade') && typeof cu.studentGrade === 'string') {
      try { require('./utils/grade-state.js').setGrade(cu.studentGrade); } catch (e) { Log.warn('[app] _mergeCloudProfile 失败', e); }
    }
  },

  async flushPendingReports() {
    const queue = ReportQueue.getQueue();
    if (!queue.length || !this.globalData.privacyAgreed || !this.globalData.cloudReady) return;
    const Cloud = require('./utils/cloud.js');
    // 并发提交（限流 3），不再逐条串行 await；失败项原样保留待下次启动重传。
    // 2026-09：离线重传统一走 submitReport 云函数（替代前端直写 reports 集合）。
    const settled = await pMap(queue, 3, async (item) => {
      const images = Array.isArray(item.images)
        ? item.images.map(image => ({ ...image }))
        : [];
      try {
        const fileIDs = [];
        for (const image of images) {
          if (!image.fileID) {
            if (!image.localPath) throw new Error('report_image_missing');
            image.fileID = await Cloud.uploadImage(image.localPath, 'report');
          }
          if (!image.fileID) throw new Error('report_image_upload_failed');
          fileIDs.push(image.fileID);
        }
        const submitRes = await Cloud.call('submitReport', {
          reason: item.reason,
          desc: item.desc,
          images: fileIDs,
          version: item.version || '',
          envType: item.envType || ''
        });
        if (!submitRes || !submitRes.ok) {
          throw new Error((submitRes && submitRes.msg) || 'submit_failed');
        }
        this._removePendingReportFiles(images);
        return null;
      } catch (e) {
        return { ...item, images };
      }
    });
    ReportQueue.setQueue(settled.filter(Boolean));
  },

  _removePendingReportFiles(images) {
    if (!wx.removeSavedFile) return;
    for (const image of images || []) {
      if (!image.localPath) continue;
      try {
        wx.removeSavedFile({ filePath: image.localPath, fail: () => {} });
      } catch (e) { Log.warn('[app] 离线反馈重传失败', e); }
    }
  }
});
