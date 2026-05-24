// utils/log.js
// 统一日志入口。生产环境 (release) 自动降级，避免上线后 console 噪音。
//
// 设计目标：
//   - log.info  仅开发/体验版输出（release 静默）
//   - log.warn  始终输出（线上排障要看）
//   - log.error 始终输出（线上排障要看）
//   - 兼容老接口：默认导出可当 console.log 用（指向 info）
//
// 直接 console.log/warn/error 仍可使用，但本工具是首选入口；
// 4.7 起，业务代码逐步迁移到这里。
//
// P3-2：_isRelease 改为运行时求值，避免 app.js 早期 require 时
//        wx.getAccountInfoSync 尚未 ready 导致永久误判 false。

function isRelease() {
  try {
    const info = (typeof wx !== 'undefined' && wx.getAccountInfoSync && wx.getAccountInfoSync()) || {};
    return !!(info && info.miniProgram && info.miniProgram.envVersion === 'release');
  } catch (e) {
    return false;
  }
}

function info(...args) {
  if (isRelease()) return; // 生产环境静默
  // eslint-disable-next-line no-console
  console.log('[I]', ...args);
}

function warn(...args) {
  // eslint-disable-next-line no-console
  console.warn('[W]', ...args);
}

function error(...args) {
  // eslint-disable-next-line no-console
  console.error('[E]', ...args);
}

module.exports = { info, warn, error, isRelease, _isRelease: isRelease() };
