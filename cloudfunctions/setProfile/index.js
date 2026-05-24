// setProfile: 写入 users 表中合规相关字段（ageGroup / aiConsent）
//
// 用于 P0-3 隐私协议确认后把本地决策同步上云，使 aiAnalyzeWrong 等云函数
// 在服务端也能强制 minor + aiConsent 闸门（防前端绕过）。
//
// 仅允许写白名单字段：ageGroup ∈ {adult, minor}，aiConsent ∈ {true, false}。
// 拒绝任何写 vip / vipExpireAt / openid 等敏感字段的请求。
const cloud = require('wx-server-sdk');
cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV });
const db = cloud.database();

const ALLOWED_AGE = new Set(['adult', 'minor']);

exports.main = async (event) => {
  const openid = cloud.getWXContext().OPENID;
  if (!openid) return { ok: false, code: 'unauthenticated', msg: '未登录' };
  // audit4-A: 接 account-guard。注销中用户不能再改 aiConsent / ageGroup，
  // 避免「注销前最后一刻重新打开 AI 同意」走告合规的跨状态场景。
  try { const { assertNotDeleting } = require('./_shared/account-guard'); await assertNotDeleting(db, openid); }
  catch (e) { return { ok:false, code:e.code || 'account_deleting', msg:'account_deleting' }; }

  const patch = {};
  if (event && typeof event.ageGroup === 'string' && ALLOWED_AGE.has(event.ageGroup)) {
    patch.ageGroup = event.ageGroup;
  }
  if (event && typeof event.aiConsent === 'boolean') {
    patch.aiConsent = event.aiConsent;
  }
  if (event && typeof event.policyVersion === 'number' && event.policyVersion > 0 && event.policyVersion < 1000) {
    patch.policyVersion = event.policyVersion;
  }
  // P4-3/D7: hintDismissed 云端存储，床面提示横幅关闭状态跨设备同步；settings 可重新打开
  if (event && typeof event.hintDismissed === 'boolean') {
    patch.hintDismissed = event.hintDismissed;
  }
  if (Object.keys(patch).length === 0) return { ok: false, code: 'no_valid_field' };
  patch.updatedAt = db.serverDate();

  const ur = await db.collection('users').where({ _openid: openid }).limit(1).get();
  if (ur.data && ur.data.length) {
    await db.collection('users').doc(ur.data[0]._id).update({ data: patch });
  } else {
    await db.collection('users').add({ data: { _openid: openid, vip: false, createdAt: db.serverDate(), ...patch } });
  }
  return { ok: true, patch };
};
