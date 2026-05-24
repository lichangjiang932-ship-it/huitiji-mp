// cloudfunctions/common/result.js
// 统一云函数返回契约：{ok, code, detail?, ...}
// - code: machine-readable enum，前端用来翻译文案 / 上报
// - detail: 中文调试详情，仅日志/开发用，前端不应直接展示
// 详见 cloudfunctions/SCHEMA.md → ErrorCodes
function ok(extra) {
  return Object.assign({ ok: true }, extra || {});
}
function fail(code, detail, extra) {
  const body = { ok: false, code: code || 'unknown' };
  if (detail) body.detail = String(detail);
  if (detail) body.msg = String(detail); // 兼容旧前端
  if (extra && typeof extra === 'object') Object.assign(body, extra);
  return body;
}
module.exports = { ok, fail };
