// moveWrong: 批量移动到另一本
const cloud = require('wx-server-sdk');
cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV });
const db = cloud.database();
const _ = db.command;

exports.main = async (event) => {
  const { ids, targetBookId } = event;
  if (!ids || !ids.length) return { ok: false, msg: '缺 ids' };
  if (targetBookId == null) return { ok: false, msg: '缺 targetBookId' };
  const openid = cloud.getWXContext().OPENID;

  // '虚拟全科本' (id='all') 在后端存为 '' (空串)
  const target = (targetBookId === 'all') ? '' : targetBookId;

  // 先拉要移动的错题原 bookId，用于之后同步 count
  const sourceBookSet = new Set();
  for (let i = 0; i < ids.length; i += 100) {
    const slice = ids.slice(i, i + 100);
    const r = await db.collection('wrongs')
      .where({ _id: _.in(slice), _openid: openid })
      .field({ bookId: true })
      .get();
    (r.data || []).forEach(d => { if (d.bookId) sourceBookSet.add(d.bookId); });
  }

  // _.in 单次上限 100, 分批
  let total = 0;
  for (let i = 0; i < ids.length; i += 100) {
    const slice = ids.slice(i, i + 100);
    const r = await db.collection('wrongs')
      .where({ _id: _.in(slice), _openid: openid })
      .update({ data: { bookId: target, updatedAt: db.serverDate() } });
    total += (r.stats && r.stats.updated) || 0;
  }
  // 同步源/目标 book 的 count
  const affected = new Set(sourceBookSet);
  if (target) affected.add(target);
  for (const bookId of affected) {
    try {
      const c = await db.collection('wrongs').where({ bookId, _openid: openid }).count();
      await db.collection('books').doc(bookId).update({ data: { count: c.total } });
    } catch (e) { /* 忽略 */ }
  }
  return { ok: true, updated: total };
};
