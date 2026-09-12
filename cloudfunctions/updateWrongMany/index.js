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
function cleanField(k, v) {
  if (k === 'tags' || k === 'knowledge' || k === 'aiSteps' || k === 'aiPlan') return cleanStringArray(v);
  if (k === 'title') return TS.sanitize(v, { max: 120 });
  if (['aiHint', 'ocrText', 'answer', 'aiAnswer', 'aiExplain'].includes(k)) return TS.sanitize(v, { max: 12000 });
  return undefined;
}

exports.main = async (event) => {
  const openid = cloud.getWXContext().OPENID;
  if (!openid) return { ok: false, code: 'unauthenticated', msg: '未登录' };
  // 2026-06-12 全功能 VIP 门禁（新用户 3 天试用）：_shared/vip-gate，VIP_GATE_DISABLED=1 急停
  const vipGate = await require('./_shared/vip-gate').requireVipOrTrial(db, openid);
  if (vipGate) return vipGate;
  // P0-5: deleting 账号闸门
  const _agBlocked = await require('./_shared/account-guard').guardNotDeleting(db, openid);
  if (_agBlocked) return _agBlocked;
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
  // 2026-09 两处修正：
  //   ① 补 failClosed —— 原来是全仓 7 个 TS.check 调用点里**唯一**漏传的，
  //      SDK 抛错/平台未开通时 text-sec 会返回 {ok:true}（fail-open），本函数又支持单批
  //      最多 500 条，等于给了「批量写入未审文本」的口子。与 updateWrong / addWrong 同口径。
  //   ② 删掉 `.slice(0, 2500)` —— 字段上限 12000，预截断会让尾部永久免审；
  //      TS.check 内部按 2500 字符完整分块（见 _shared/text-sec.js「调用方不得预先截断」）。
  const checkBlob = ['title','aiHint','ocrText','answer','aiAnswer','aiExplain']
    .map(k => (typeof data[k] === 'string' ? data[k] : ''))
    .filter(Boolean).join('\n');
  if (checkBlob) {
    const sec = await TS.check(cloud, openid, checkBlob, { failClosed: true });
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
