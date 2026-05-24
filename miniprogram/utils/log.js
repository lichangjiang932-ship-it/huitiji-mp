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

let _isRelease = false;
try {
  const info = (wx && wx.getAccountInfoSync && wx.getAccountInfoSync()) || {};
  // miniProgram.envVersion: develop | trial | release
  _isRelease = info && info.miniProgram && info.miniProgram.envVersion === 'release';
} catch (e) {
  _isRelease = false;
}

function info(...args) {
  if (_isRelease) return; // 生产环境静默
  console.log('[I]', ...args);
}

function warn(...args) {
  console.warn('[W]', ...args);
}

function error(...args) {
  console.error('[E]', ...args);
}

module.exports = { info, warn, error, _isRelease };
