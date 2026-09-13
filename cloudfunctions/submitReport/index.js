// submitReport: 用户反馈/举报提交（云函数统一入口，替代前端直写 reports 集合）
//
// 入参: { reason, desc, images?: fileID[], version?, envType? }
// 出参: { ok, _id? }
//
// 安全校验：
//   - 登录态（openid 必填）
//   - 限流（10s/3 次，防刷）
//   - 文本内容安全（reason + desc 过 msgSecCheck，fail-closed）
//   - 图片 fileID 归属校验（每张图必须属于当前用户，防越权引用他人图片）
//   - 字段白名单 + 长度限制（防注入/防超大文档）
const cloud = require('wx-server-sdk');
cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV });
const db = cloud.database();
const { isOwnedPathStrict } = require('./_shared/path-guard');
const RL = require('./_shared/rate-limit');
const TS = require('./_shared/text-sec');
const Log = require('./_shared/log');
const { guardNotDeleting } = require('./_shared/account-guard');

const MAX_REASON_LEN = 60;
const MAX_DESC_LEN = 2000;
const MAX_IMAGES = 6;
const MAX_FILEID_LEN = 300;

function cleanStr(v, max) {
  if (v == null) return '';
  return String(v).slice(0, max);
}

exports.main = async (event) => {
  const openid = cloud.getWXContext().OPENID;
  if (!openid) return { ok: false, code: 'unauthenticated', msg: '未登录' };

  // 限流：10s/3 次（反馈提交不频繁，严些防刷）
  if (!await RL.allow(db, 'submitReport:' + openid, 10000, 3)) {
    return { ok: false, code: 'rate_limited', msg: '操作过于频繁，请稍后再试' };
  }

  // 注销中账号防写污染（reports 是 deleteAccount 的清理对象，别让在途反馈追着清）
  const _agBlocked = await guardNotDeleting(db, openid);
  if (_agBlocked) return _agBlocked;

  const raw = event || {};
  const reason = cleanStr(raw.reason, MAX_REASON_LEN);
  const desc = cleanStr(raw.desc, MAX_DESC_LEN);
  const version = cleanStr(raw.version, 20);
  const envType = cleanStr(raw.envType, 20);

  if (!reason && !desc) {
    return { ok: false, code: 'missing_param', msg: '反馈内容不能为空' };
  }

  // 图片 fileID 校验：白名单过滤 + 归属校验
  let images = [];
  if (Array.isArray(raw.images)) {
    images = raw.images
      .filter(fid => typeof fid === 'string' && fid.length > 0 && fid.length <= MAX_FILEID_LEN)
      .slice(0, MAX_IMAGES);
    for (const fid of images) {
      if (!isOwnedPathStrict(fid, openid)) {
        return { ok: false, code: 'permission_denied', msg: '图片无权限' };
      }
    }
  }

  // 文本内容安全：reason + desc 拼接后过 msgSecCheck，fail-closed
  const secText = [reason, desc].filter(Boolean).join('\n');
  if (secText) {
    const sec = await TS.check(cloud, openid, secText, { failClosed: true });
    if (!sec.ok) {
      return { ok: false, code: 'content_blocked', msg: '内容含不适宜信息，请修改后再提交', reason: sec.reason };
    }
  }

  // 写入 reports 集合（字段白名单，不接受前端任意字段）
  try {
    const r = await db.collection('reports').add({
      data: {
        _openid: openid,
        reason,
        desc,
        images,
        imageCount: images.length,
        version,
        envType,
        createdAt: db.serverDate(),
        serverAt: db.serverDate()
      }
    });
    return { ok: true, _id: r && r._id };
  } catch (e) {
    Log.error('[submitReport] db add failed:', e && (e.errMsg || e.message || e));
    return { ok: false, code: 'server_error', msg: '提交失败，请稍后重试' };
  }
};
