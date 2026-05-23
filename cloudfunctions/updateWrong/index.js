// updateWrong: 改写一道错题（练习+1 / mastery / lastCorrect / 任意字段）
const cloud = require('wx-server-sdk');
cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV });
const db = cloud.database();
const _ = db.command;

// 注意 (audit C2)：bookId / subject / grade / gradeBase / term 这类“归属类”字段
// 不走 updateWrong，请调 moveWrong（跨本子）。 detail 页的 AI 识别学科不会覆盖原 subject。
const ALLOWED = [
  'practiced', 'mastery', 'lastCorrect', 'lastPracticeAt',
  'title', 'tags', 'aiHint', 'ocrText',
  'answer', 'knowledge', 'aiAnswer', 'aiExplain', 'aiSteps', 'aiPlan'
];

function cleanString(v, max = 1000) {
  if (v == null) return '';
  return String(v).slice(0, max);
}

function cleanStringArray(v, maxItems = 30, maxLen = 100) {
  if (!Array.isArray(v)) return [];
  return v
    .filter(x => x != null && typeof x !== 'object')
    .map(x => cleanString(x, maxLen))
    .filter(Boolean)
    .slice(0, maxItems);
}

const SUBJECT_WHITELIST = ['语文','数学','英语','物理','化学','生物','政治','历史','地理','信息技术','其他'];
function normalizeSubject(v) {
  const s = cleanString(v, 20).trim();
  if (SUBJECT_WHITELIST.includes(s)) return s;
  // 软匹配：去空格、繁简、别名
  const map = { 'math':'数学','数 学':'数学','english':'英语','chinese':'语文','science':'物理' };
  if (map[s.toLowerCase()]) return map[s.toLowerCase()];
  return '其他';
}

function cleanField(k, v) {
  if (['practiced', 'mastery', 'lastPracticeAt'].includes(k)) {
    return Number(v) || 0;
  }
  if (k === 'lastCorrect') return !!v;
  if (k === 'tags' || k === 'knowledge' || k === 'aiSteps' || k === 'aiPlan') {
    return cleanStringArray(v);
  }
  // subject / grade / gradeBase / term / bookId 已从 ALLOWED 刪除，不会走到这里
  if (['title'].includes(k)) {
    return cleanString(v, 120);
  }
  if (['aiHint', 'ocrText', 'answer', 'aiAnswer', 'aiExplain'].includes(k)) {
    return cleanString(v, 12000);
  }
  return undefined;
}

exports.main = async (event) => {
  event = event || {};
  const patch = event.patch && typeof event.patch === 'object' && !Array.isArray(event.patch)
    ? event.patch
    : {};
  const inc = event.inc && typeof event.inc === 'object' && !Array.isArray(event.inc)
    ? event.inc
    : null;
  const id = cleanString(event && event.id, 80);
  if (!id) return { ok: false, msg: '缺 id' };
  const openid = cloud.getWXContext().OPENID;
  // M5: 拒绝注销中用户写
  try {
    const u = await db.collection('users').where({ _openid: openid, deleting: true }).limit(1).get();
    if (u.data && u.data.length) return { ok: false, msg: 'account_deleting' };
  } catch (_) {}

  // 白名单字段
  const data = {};
  for (const k of Object.keys(patch)) {
    if (!ALLOWED.includes(k)) continue;
    const val = cleanField(k, patch[k]);
    if (val !== undefined) data[k] = val;
  }
  if (inc && typeof inc === 'object') {
    for (const k of Object.keys(inc)) {
      if (ALLOWED.includes(k)) data[k] = _.inc(Number(inc[k]) || 0);
    }
  }
  data.updatedAt = db.serverDate();

  // 原子校验归属：只更新当前 openid 自己的，避免 get 后再 update 的竞态
  const r = await db.collection('wrongs').where({ _id: id, _openid: openid }).update({ data });
  if (!r.stats || !r.stats.updated) return { ok: false, msg: '记录不存在或无权限' };
  return { ok: true, stats: r.stats };
};
