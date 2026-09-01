// common/lib/log.js
// 云函数统一日志入口。与前端 utils/log.js 接口一致（info/warn/error），
// 前后端日志检索口径统一，便于跨端排障。
//
// 设计：
//   - info  默认输出（云函数日志是运维唯一排障手段，诊断日志出问题时要看得到）；
//           设 LOG_LEVEL=warn 或 error 时静默降噪。
//   - warn  LOG_LEVEL=error 时静默；否则输出（降级/容错路径）。
//   - error 始终输出（致命/兜底，排障必看）。
//
// 与前端 utils/log.js 的差异：云函数没有 wx.getAccountInfoSync，无法区分开发/正式版，
// 改用 process.env.LOG_LEVEL 控制级别。默认全开，需降噪时设环境变量。
// 前缀 [I]/[W]/[E] 与前端一致，便于在云开发函数日志里过滤。

function level() {
  return String(process.env.LOG_LEVEL || 'info').toLowerCase();
}

function info(...args) {
  if (level() !== 'info') return;
  // eslint-disable-next-line no-console
  console.log('[I]', ...args);
}

function warn(...args) {
  if (level() === 'error') return;
  // eslint-disable-next-line no-console
  console.warn('[W]', ...args);
}

function error(...args) {
  // eslint-disable-next-line no-console
  console.error('[E]', ...args);
}

module.exports = { info, warn, error, level };
