// secCheck: 文本/图片内容安全检测（微信开放接口）
// 入参: { type: 'text', value: '...' } | { type: 'image', fileID: '...' }
// 出参: { ok, safe, reason?, msg? }
// - ok=true && safe=true  → 内容安全
// - ok=true && safe=false → 内容违规
// - ok=false              → 检测失败/未开通；safe 字段语义见 reason，调用方应据此 fail-closed
// 注意: 需要在 miniprogram-app/cloudbase 控制台开通 security.msgSecCheck/imgSecCheck 能力
const cloud = require('wx-server-sdk');
cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV });
const db = cloud.database();
const { isOwnedPathStrict } = require('./_shared/path-guard');
const RL = require('./_shared/rate-limit');
const { inferImageMime } = require('./_shared/image-mime');
const Log = require('./_shared/log');

function notEnabledCode(code, errStr) {
  // 87014 业务码; 604100 / -604100 平台能力未开通
  return code === 87014 ||
         code === 604100 || code === -604100 ||
         /87014/.test(errStr) ||
         /604100/.test(errStr);
}

exports.main = async (event) => {
  const openid = cloud.getWXContext().OPENID;
  if (!openid) return { ok: false, safe: false, reason: 'unauthenticated' };
  const type = event && event.type;
  // 防刷：10s/20 次，超过即拒
  if (!await RL.allow(db, 'secCheck:' + openid, 10000, 20)) {
    return { ok: false, safe: false, reason: 'rate_limited', code: 'rate_limited' };
  }
  try {
    if (type === 'text') {
      const value = String(event.value || '').slice(0, 500);
      if (!value) return { ok: true, safe: true };
      if (!cloud.openapi || !cloud.openapi.security || !cloud.openapi.security.msgSecCheck) {
        return { ok: false, safe: null, reason: 'sec_not_enabled' };
      }
      await cloud.openapi.security.msgSecCheck({
        content: value, version: 2, scene: 1, openid
      });
      return { ok: true, safe: true };
    }
    if (type === 'image') {
      const fileID = String(event.fileID || '');
      if (!fileID) return { ok: false, safe: false, reason: 'missing_fileid' };
      // 越权防护：只允许检测属于本人的 fileID，否则任意已登录用户可下载任意云存储文件
      if (!isOwnedPathStrict(fileID, openid)) {
        return { ok: false, safe: false, code: 'permission_denied', reason: 'path_not_owned' };
      }
      if (!cloud.openapi || !cloud.openapi.security || !cloud.openapi.security.imgSecCheck) {
        return { ok: false, safe: null, reason: 'sec_not_enabled' };
      }
      const r = await cloud.downloadFile({ fileID });
      // H5: 按真实 magic bytes 推断 contentType（jpeg/png/webp），不再硬编码 jpeg
      await cloud.openapi.security.imgSecCheck({
        media: { contentType: inferImageMime(r.fileContent), value: r.fileContent },
        version: 2, scene: 1, openid
      });
      return { ok: true, safe: true };
    }
    return { ok: false, safe: false, reason: 'unknown_type' };
  } catch (e) {
    const code = e && (e.errCode || e.code);
    const errStr = (e && (e.message || JSON.stringify(e))) || '';
    // 87014 = 内容含违法违规
    if (code === 87014 || /risky|content/i.test(errStr)) {
      return { ok: true, safe: false, msg: '检测到不适宜内容，请修改' };
    }
    // 能力未开通：明确告诉调用方 sec_not_enabled
    if (notEnabledCode(code, errStr) && code !== 87014) {
      return { ok: false, safe: null, reason: 'sec_not_enabled' };
    }
    // 其他错误（网络/SDK 异常）：fail-closed，调用方必须拒绝
    Log.warn('[secCheck] error:', code, errStr);
    return { ok: false, safe: false, reason: 'sec_check_error' };
  }
};
