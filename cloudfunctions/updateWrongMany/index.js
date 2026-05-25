// updateWrongMany: 批量打 patch（同一份 patch 应用到多个 wrongs）
// 入参 { ids: string[], patch: {ocrText?, ...} }
// 出参 { ok, updated }
const cloud = require('wx-server-sdk');
cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV });
const db = cloud.database();
const _ = db.command;
const TS = require('./_shared/text-sec');

// 注意 (audit C2)：bookId / subject / grade / gradeBase / term 不可走本函数，请使用 moveWrong。
const ALLOWED = [
  'title', 'tags', 'aiHint', 'ocrText',
  'answer', 'knowledge', 'aiAnswer', 'aiExplain', 'aiSteps', 'aiPlan'
];

function cleanString(v, max = 1000) {
  if (v == null) return '';
  return String(v).slice(0, max);
}
function cleanStringArray(v, maxItems = 30, maxLen = 100) {
  if (!Array.isArray(v)) return [];
  return v.filter(x => x != null && typeof x !== 'object')
          .map(x => cleanString(x, maxLen)).filter(Boolean).slice(0, maxItems);
}
const { SUBJECTS } = require('./_shared/constants');
// eslint-disable-next-line no-unused-vars
function normalizeSubject(v) {
  const s = cleanString(v, 20).trim();
  return SUBJECTS.includes(s) ? s : '其他'; // I5
}
function cleanField(k, v) {
  if (k === 'tags' || k === 'knowledge' || k === 'aiSteps' || k === 'aiPlan') return cleanStringArray(v);
  if (k === 'title') return TS.sanitize(v, { max: 120 });
  if (['aiHint', 'ocrText', 'answer', 'aiAnswer', 'aiExplain'].includes(k)) return TS.sanitize(v, { max: 12000 });
  return undefined;
}

exports.main = async (event) => {
  const openid = cloud.getWXContext().OPENID;
  if (!openid) return { ok: false, code: 'unauthenticated', msg: '未登录' };
  // P0-5: deleting 账号闸门
  try { const { assertNotDeleting } = require('./_shared/account-guard'); await assertNotDeleting(db, openid); }
  catch (e) { return { ok:false, code:e.code, msg:'account_deleting' }; }
  // audit4-D: rate-limit。2s/2 次（批量写重，严些防滥用）
  const RL = require('./_shared/rate-limit');
  if (!await RL.allow(db, 'updateWrongMany:' + openid, 2000, 2)) {
    return { ok:false, code:'rate_limited', msg:'操作过于频繁' };
  }
  event = event || {};
  const ids = (Array.isArray(event.ids) ? event.ids : [])
    .filter(x => x && typeof x !== 'object')
    .map(x => cleanString(x, 80))
    .filter(Boolean)
    .slice(0, 500);
  if (!ids.length) return { ok: false, code: 'missing_param', msg: '缺 ids' };

  const patchIn = event.patch && typeof event.patch === 'object' && !Array.isArray(event.patch) ? event.patch : {};
  const data = {};
  for (const k of Object.keys(patchIn)) {
    if (!ALLOWED.includes(k)) continue;
    const v = cleanField(k, patchIn[k]);
    if (v !== undefined) data[k] = v;
  }
  if (!Object.keys(data).length) return { ok: false, code: 'no_valid_field', msg: '无可更新字段' };
  data.updatedAt = db.serverDate();

  // P1-4: 用户写入路径 msgSecCheck
  const checkBlob = ['title','aiHint','ocrText','answer','aiAnswer','aiExplain']
    .map(k => (typeof data[k] === 'string' ? data[k] : ''))
    .filter(Boolean).join('\n').slice(0, 2500);
  if (checkBlob) {
    const sec = await TS.check(cloud, openid, checkBlob);
    if (!sec.ok) return { ok: false, code: sec.code || 'content_blocked', msg: '内容含有违规信息' };
  }

  // _.in 单次上限 100，分批 update
  let updated = 0;
  for (let i = 0; i < ids.length; i += 100) {
    const slice = ids.slice(i, i + 100);
    const r = await db.collection('wrongs')
      .where({ _id: _.in(slice), _openid: openid })
      .update({ data });
    updated += (r.stats && r.stats.updated) || 0;
  }
  return { ok: true, updated };
};
