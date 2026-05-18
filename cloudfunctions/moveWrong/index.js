// moveWrong: 批量移动到另一本
const cloud = require('wx-server-sdk');
cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV });
const db = cloud.database();
const _ = db.command;

exports.main = async (event) => {
  const { ids, targetBookId } = event;
  if (!ids || !ids.length) return { ok: false, msg: '缺 ids' };
  if (!targetBookId) return { ok: false, msg: '缺 targetBookId' };
  const openid = cloud.getWXContext().OPENID;

  const r = await db.collection('wrongs')
    .where({ _id: _.in(ids), _openid: openid })
    .update({ data: { bookId: targetBookId, updatedAt: db.serverDate() } });
  return { ok: true, updated: r.stats.updated };
};
