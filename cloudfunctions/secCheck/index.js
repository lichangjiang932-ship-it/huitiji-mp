// secCheck: 文本/图片内容安全检测（微信开放接口）
// 入参: { type: 'text', value: '...' } | { type: 'image', fileID: '...' }
// 出参: { ok, safe, msg }
// 注意: 需要在 miniprogram-app/cloudbase 控制台开通 security.msgSecCheck/imgSecCheck 能力
const cloud = require('wx-server-sdk');
cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV });

exports.main = async (event) => {
  const openid = cloud.getWXContext().OPENID;
  if (!openid) return { ok: false, msg: '未登录' };
  const type = event && event.type;
  try {
    if (type === 'text') {
      const value = String(event.value || '').slice(0, 500);
      if (!value) return { ok: true, safe: true };
      if (!cloud.openapi || !cloud.openapi.security || !cloud.openapi.security.msgSecCheck) {
        return { ok: true, safe: true, msg: 'security.msgSecCheck 未开通，已放行' };
      }
      await cloud.openapi.security.msgSecCheck({
        content: value, version: 2, scene: 1, openid
      });
      return { ok: true, safe: true };
    }
    if (type === 'image') {
      const fileID = String(event.fileID || '');
      if (!fileID) return { ok: false, msg: '缺 fileID' };
      if (!cloud.openapi || !cloud.openapi.security || !cloud.openapi.security.imgSecCheck) {
        return { ok: true, safe: true, msg: 'security.imgSecCheck 未开通，已放行' };
      }
      const r = await cloud.downloadFile({ fileID });
      await cloud.openapi.security.imgSecCheck({
        media: { contentType: 'image/jpeg', value: r.fileContent },
        version: 2, scene: 1, openid
      });
      return { ok: true, safe: true };
    }
    return { ok: false, msg: '未知 type' };
  } catch (e) {
    // 微信 87014 = 内容含违法违规
    const code = e && (e.errCode || e.code);
    if (code === 87014 || /risky|content/i.test(JSON.stringify(e))) {
      return { ok: true, safe: false, msg: '检测到不适宜内容，请修改' };
    }
    // 接口未开通/网络错误 → 放行（避免阻断主流程）
    return { ok: true, safe: true, msg: 'check skipped: ' + (e && e.message || '')};
  }
};
