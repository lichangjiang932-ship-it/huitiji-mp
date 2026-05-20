// updateWrongMany: 批量打 patch（同一份 patch 应用到多个 wrongs）
// 入参 { ids: string[], patch: {ocrText?, ...} }
// 出参 { ok, updated }
const cloud = require('wx-server-sdk');
cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV });
const db = cloud.database();
const _ = db.command;

const ALLOWED = [
  'title', 'tags', 'aiHint', 'ocrText', 'bookId',
  'subject', 'grade', 'gradeBase', 'term',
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
const SUBJECT_WHITELIST = ['语文','数学','英语','物理','化学','生物','政治','历史','地理','信息技术','其他'];
function normalizeSubject(v) {
  const s = cleanString(v, 20).trim();
  return SUBJECT_WHITELIST.includes(s) ? s : '其他'; // I5
}
function cleanField(k, v) {
  if (k === 'tags' || k === 'knowledge' || k === 'aiSteps' || k === 'aiPlan') return cleanStringArray(v);
  if (k === 'subject') return normalizeSubject(v);
  if (['title', 'grade', 'gradeBase', 'term', 'bookId'].includes(k)) return cleanString(v, 120);
  if (['aiHint', 'ocrText', 'answer', 'aiAnswer', 'aiExplain'].includes(k)) return cleanString(v, 12000);
  return undefined;
}

exports.main = async (event) => {
  const openid = cloud.getWXContext().OPENID;
  if (!openid) return { ok: false, msg: '未登录' };
  event = event || {};
  const ids = (Array.isArray(event.ids) ? event.ids : [])
    .filter(x => x && typeof x !== 'object')
    .map(x => cleanString(x, 80))
    .filter(Boolean)
    .slice(0, 500);
  if (!ids.length) return { ok: false, msg: '缺 ids' };

  const patchIn = event.patch && typeof event.patch === 'object' && !Array.isArray(event.patch) ? event.patch : {};
  const data = {};
  for (const k of Object.keys(patchIn)) {
    if (!ALLOWED.includes(k)) continue;
    const v = cleanField(k, patchIn[k]);
    if (v !== undefined) data[k] = v;
  }
  if (!Object.keys(data).length) return { ok: false, msg: '无可更新字段' };
  data.updatedAt = db.serverDate();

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
