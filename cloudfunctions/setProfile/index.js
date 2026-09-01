// setProfile: 写入 users 表中允许的用户资料 / 合规字段。
//
// 白名单字段：
//   ageGroup ∈ {adult, minor}、aiConsent(bool)、policyVersion(num)、hintDismissed(bool)
//   avatar(cloud:// 私有段 fileID)、studentGrade、nickname、region、gender、school（string）
//
// 用户使用 AI 零打扰：前端已无 AI 授权开关 / 年龄选择，ageGroup/aiConsent 不再受限翻转。
// 敏感字段（vip / vipExpireAt / openid 等）绝不进白名单，防前端越权。
const cloud = require('wx-server-sdk');
cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV });
const db = cloud.database();
const { ensureUser } = require('./_shared/ensure-user');

const ALLOWED_AGE = new Set(['adult', 'minor']);
// 资料字段长度上限（防止超长写入）
const MAX_LEN = { studentGrade: 32, nickname: 32, region: 64, gender: 8, school: 48 };
const PROFILE_FIELDS = [
  'avatar', 'studentGrade', 'nickname', 'region', 'gender', 'school',
  'hintDismissed', 'ageGroup', 'aiConsent', 'policyVersion'
];

function shapeProfile(user) {
  if (!user || typeof user !== 'object') return null;
  const profile = {};
  PROFILE_FIELDS.forEach(key => {
    if (Object.prototype.hasOwnProperty.call(user, key)) profile[key] = user[key];
  });
  return profile;
}

// avatar 私有段校验：cloud:// 下必须有一段 === openid 且其父目录是 avatar/avatars/images/user。
// 现网前端 uploadImage(..., 'avatar') 落 avatar/<openid>/...；cover 走 images/user/<openid>/。
const AVATAR_PARENT_DIRS = new Set(['avatar', 'avatars', 'user']);
function isOwnedAvatar(filePath, openid) {
  if (!filePath || !openid) return false;
  const m = String(filePath).match(/^cloud:\/\/[^/]+\/(.+)$/);
  if (!m) return false;
  const parts = m[1].split('/');
  for (let i = 1; i < parts.length - 1; i++) {
    if (parts[i] === openid && AVATAR_PARENT_DIRS.has(parts[i - 1])) return true;
  }
  return false;
}

exports.main = async (event) => {
  const openid = cloud.getWXContext().OPENID;
  if (!openid) return { ok: false, code: 'unauthenticated', msg: '未登录' };
  // rate-limit：资料写入，2s/3 防连续提交刷 users 表
  const RL = require('./_shared/rate-limit');
  if (!await RL.allow(db, 'setProfile:' + openid, 2000, 3)) {
    return { ok: false, code: 'rate_limited', msg: '操作过于频繁' };
  }
  // audit4-A: 接 account-guard。注销中用户不能再改资料。
  const _agBlocked = await require('./_shared/account-guard').guardNotDeleting(db, openid);
  if (_agBlocked) return _agBlocked;

  // 先读当前 doc 用于变更检测 / 审计
  const ur = await db.collection('users').where({ _openid: openid }).limit(1).get();
  const cur = (ur.data && ur.data[0]) || null;
  // users 集合是 ADMINONLY；客户端只可通过此投影读取本人非敏感资料。
  // 明确排除 vip/trial/deleting/consentHistory 等服务端状态。
  if (event && event.op === 'get') {
    return { ok: true, profile: shapeProfile(cur) };
  }
  const oldAvatar = cur && typeof cur.avatar === 'string' && isOwnedAvatar(cur.avatar, openid)
    ? cur.avatar
    : '';

  const patch = {};
  const auditFrom = {};
  const auditTo = {};
  if (event && typeof event.ageGroup === 'string' && ALLOWED_AGE.has(event.ageGroup)) {
    // 零打扰产品规则（2026-06-04 设计文档）：ageGroup 是历史遗留字段，不再控制任何
    // AI 权限，也不设 minor→adult 切换锁（deleteaccount-minor-tombstone.test 钉此契约；
    // 墓碑机制只用于注销重建时恢复历史标记）。
    if (!cur || cur.ageGroup !== event.ageGroup) {
      auditFrom.ageGroup = cur ? cur.ageGroup : null;
      auditTo.ageGroup = event.ageGroup;
      patch.ageGroup = event.ageGroup;
    }
  }
  if (event && typeof event.aiConsent === 'boolean') {
    if (!cur || cur.aiConsent !== event.aiConsent) {
      auditFrom.aiConsent = cur ? cur.aiConsent : null;
      auditTo.aiConsent = event.aiConsent;
      patch.aiConsent = event.aiConsent;
    }
  }
  if (event && typeof event.policyVersion === 'number' && event.policyVersion > 0 && event.policyVersion < 1000) {
    patch.policyVersion = event.policyVersion;
  }
  // P4-3/D7: hintDismissed 云端存储，首页提示横幅关闭状态跨设备同步；settings 可重新打开
  if (event && typeof event.hintDismissed === 'boolean') {
    patch.hintDismissed = event.hintDismissed;
  }
  // 资料字段迁云（换设备恢复）：avatar 须为本人私有段 cloud:// fileID。
  // 前端 uploadImage(local, 'avatar') 落 avatar/<openid>/...，校验路径含 /<openid>/ 目录段，
  // 拒绝写入临时路径或他人路径，防越权 / 持久化无效临时图。
  if (event && typeof event.avatar === 'string') {
    if (event.avatar === '' || isOwnedAvatar(event.avatar, openid)) {
      patch.avatar = event.avatar;
    }
  }
  ['studentGrade', 'nickname', 'region', 'gender', 'school'].forEach(k => {
    if (event && typeof event[k] === 'string') {
      patch[k] = event[k].slice(0, MAX_LEN[k]);
    }
  });
  if (Object.keys(patch).length === 0) return { ok: false, code: 'no_valid_field' };
  patch.updatedAt = db.serverDate();

  // 落 audit 到 consentHistory（append）。only when ageGroup/aiConsent 实际变化才记。
  const _ = db.command;
  const auditEntry = (Object.keys(auditTo).length > 0)
    ? { from: auditFrom, to: auditTo, at: Date.now() }
    : null;

  if (cur) {
    const upd = { data: { ...patch } };
    if (auditEntry) upd.data.consentHistory = _.push([auditEntry]);
    await db.collection('users').doc(cur._id).update(upd);
  } else {
    // doc 不存在：走 ensure-user 单一入口建档，先查 consent_tombstones 恢复
    // trialEndAt/minor（命中不发新试用），堵「注销→setProfile 抢先建档刷新试用」旁路（P1-A）。
    // patch 里只含资料/合规白名单字段，绝不含 trialEndAt/vip，故墓碑口径不会被覆盖。
    const initPatch = { ...patch };
    if (auditEntry) initPatch.consentHistory = [auditEntry];
    await ensureUser(db, openid, initPatch);
  }
  // 头像替换或清空成功后，尽力删除旧的本人头像，避免云存储长期堆积。
  if (oldAvatar && Object.prototype.hasOwnProperty.call(patch, 'avatar') && patch.avatar !== oldAvatar) {
    try { await cloud.deleteFile({ fileList: [oldAvatar] }); } catch (e) {}
  }
  return { ok: true, patch };
};

exports._test = { shapeProfile, PROFILE_FIELDS };
