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

  // _.in 单次上限 100, 分批
  let total = 0;
  for (let i = 0; i < ids.length; i += 100) {
    const slice = ids.slice(i, i + 100);
    const r = await db.collection('wrongs')
      .where({ _id: _.in(slice), _openid: openid })
      .update({ data: { bookId: target, updatedAt: db.serverDate() } });
    total += (r.stats && r.stats.updated) || 0;
  }
  return { ok: true, updated: total };
};
