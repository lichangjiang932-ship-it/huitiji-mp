// moveWrong: 批量移动当前用户自己的错题到另一本
const cloud = require('wx-server-sdk');
cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV });
const db = cloud.database();
const _ = db.command;

function cleanString(v, max = 80) {
  if (v == null || typeof v === 'object') return '';
  return String(v).slice(0, max);
}

function cleanIdList(v, maxItems = 200) {
  if (!Array.isArray(v)) return [];
  return v
    .filter(x => x != null && typeof x !== 'object')
    .map(x => cleanString(x, 80))
    .filter(Boolean)
    .slice(0, maxItems);
}

exports.main = async (event = {}) => {
  const openid = cloud.getWXContext().OPENID;
  if (!openid) return { ok: false, code: 'unauthenticated', msg: '未登录' };

  // P0-5: deleting 账号闸门
  try { const { assertNotDeleting } = require('./_shared/account-guard'); await assertNotDeleting(db, openid); }
  catch (e) { return { ok:false, code:e.code, msg:'账号正在注销中，请稍后重试' }; }
  // audit4-D: rate-limit。1s/5 次（跨本子移动高频正常，限制狂点）
  const RL = require('./_shared/rate-limit');
  if (!await RL.allow(db, 'moveWrong:' + openid, 1000, 5)) {
    return { ok:false, code:'rate_limited', msg:'操作过于频繁' };
  }

  const list = cleanIdList(event.ids);
  const targetRaw = cleanString(event.targetBookId, 80);
  if (!list.length) return { ok: false, code: 'missing_param', msg: '缺 ids' };
  if (event.targetBookId == null) return { ok: false, code: 'missing_param', msg: '缺 targetBookId' };

  // '虚拟全科本' (id='all') 在后端存为 '' (空串)
  const target = targetRaw === 'all' ? '' : targetRaw;

  // 目标本必须属于当前用户；移动到全科本('')除外
  if (target) {
    const targetDoc = await db.collection('books').doc(target).get().catch(() => null);
    if (!targetDoc || !targetDoc.data || targetDoc.data._openid !== openid) {
      return { ok: false, code: 'permission_denied', msg: '目标错题本不存在或无权限' };
    }
  }

  // 先拉要移动的错题，校验所有 ids 都属于当前用户，并记录原 bookId
  let foundCount = 0;
  const sourceBookSet = new Set();
  for (let i = 0; i < list.length; i += 100) {
    const slice = list.slice(i, i + 100);
    const r = await db.collection('wrongs')
      .where({ _id: _.in(slice), _openid: openid })
      .field({ bookId: true })
      .get();
    const rows = r.data || [];
    foundCount += rows.length;
    rows.forEach(d => { if (d.bookId) sourceBookSet.add(d.bookId); });
  }
  if (foundCount !== list.length) {
    return { ok: false, code: 'permission_denied', msg: '部分错题不存在或无权限' };
  }

  // _.in 单次上限 100, 分批
  let total = 0;
  for (let i = 0; i < list.length; i += 100) {
    const slice = list.slice(i, i + 100);
    const r = await db.collection('wrongs')
      .where({ _id: _.in(slice), _openid: openid })
      .update({ data: { bookId: target, updatedAt: db.serverDate() } });
    total += (r.stats && r.stats.updated) || 0;
  }

  // 同步源/目标 book 的 count
  // audit4 P1-4 防御纵深: books.update 用 where({_id, _openid}) 形式，
  // 万一上游 source/target 权限校验被改/绕过，DB 层仍能挡住跨 owner 写入。
  const affected = new Set(sourceBookSet);
  if (target) affected.add(target);
  for (const bookId of affected) {
    try {
      const c = await db.collection('wrongs').where({ bookId, _openid: openid }).count();
      await db.collection('books')
        .where({ _id: bookId, _openid: openid })
        .update({ data: { count: c.total } });
    } catch (e) { /* 忽略 */ }
  }
  return { ok: true, updated: total };
};
