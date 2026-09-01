// 用户资料同步单一入口：白名单补丁、头像上传、失败待重试。
const C = require('./cloud.js');
const Log = require('../utils/log.js');

const PENDING_KEY = '__profile_pending';
const PROFILE_FIELDS = ['studentGrade', 'nickname', 'region', 'gender', 'school'];

function isCloudFileID(value) {
  return typeof value === 'string' && value.indexOf('cloud://') === 0;
}

function buildPatch(profile = {}) {
  const patch = {};
  if (typeof profile.avatar === 'string' && (profile.avatar === '' || isCloudFileID(profile.avatar))) {
    patch.avatar = profile.avatar;
  }
  PROFILE_FIELDS.forEach((key) => {
    if (typeof profile[key] === 'string') patch[key] = profile[key];
  });
  // 合规字段保留：main 的 setProfile 仍完整支持 ageGroup/aiConsent/hintDismissed。
  // 此处与后端白名单对齐，避免本同步入口悄悄断掉年龄分组 / AI 授权 / 提示关闭状态。
  if (typeof profile.ageGroup === 'string') patch.ageGroup = profile.ageGroup;
  if (typeof profile.aiConsent === 'boolean') patch.aiConsent = profile.aiConsent;
  if (typeof profile.hintDismissed === 'boolean') patch.hintDismissed = profile.hintDismissed;
  return patch;
}

function getPendingPatch() {
  try {
    const stored = wx.getStorageSync(PENDING_KEY);
    return buildPatch(stored && typeof stored === 'object' ? stored : {});
  } catch (e) {
    return {};
  }
}

function queuePendingPatch(patch) {
  const merged = { ...getPendingPatch(), ...buildPatch(patch) };
  try { wx.setStorageSync(PENDING_KEY, merged); } catch (e) { Log.warn('[profile-sync] queuePendingPatch 失败', e); }
  return merged;
}

function clearPendingPatch() {
  try { wx.removeStorageSync(PENDING_KEY); } catch (e) { Log.warn('[profile-sync] clearPendingPatch 失败', e); }
}

async function uploadAvatar(path) {
  if (typeof path !== 'string' || !path || isCloudFileID(path)) return path || '';
  return C.uploadImage(path, 'avatar');
}

async function syncProfile(profile) {
  const patch = { ...getPendingPatch(), ...buildPatch(profile) };
  if (!Object.keys(patch).length) return { ok: true, patch };
  try {
    const result = await C.call('setProfile', patch);
    if (!result || result.ok !== true) throw new Error((result && result.msg) || 'profile_sync_failed');
    clearPendingPatch();
    return { ok: true, patch };
  } catch (error) {
    queuePendingPatch(patch);
    return { ok: false, patch, error };
  }
}

async function flushPendingPatch() {
  const patch = getPendingPatch();
  if (!Object.keys(patch).length) return { ok: true, patch };
  try {
    const result = await C.call('setProfile', patch);
    if (!result || result.ok !== true) throw new Error((result && result.msg) || 'profile_sync_failed');
    clearPendingPatch();
    return { ok: true, patch };
  } catch (error) {
    return { ok: false, patch, error };
  }
}

module.exports = {
  PENDING_KEY,
  PROFILE_FIELDS,
  isCloudFileID,
  buildPatch,
  getPendingPatch,
  queuePendingPatch,
  clearPendingPatch,
  uploadAvatar,
  syncProfile,
  flushPendingPatch
};
