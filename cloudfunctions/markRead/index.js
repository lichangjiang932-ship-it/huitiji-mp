// markRead: 消息已读
const cloud = require('wx-server-sdk');
cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV });
const db = cloud.database();
const _ = db.command;

exports.main = async (event) => {
  const { id, ids, all } = event;
  const openid = cloud.getWXContext().OPENID;

  if (all) {
    const r = await db.collection('messages')
      .where({ _openid: openid, read: false })
      .update({ data: { read: true, readAt: db.serverDate() } });
    return { ok: true, updated: r.stats.updated };
  }

  const list = ids && ids.length ? ids : (id ? [id] : []);
  if (!list.length) return { ok: false, msg: '缺 id/ids/all' };

  const r = await db.collection('messages')
    .where({ _id: _.in(list), _openid: openid })
    .update({ data: { read: true, readAt: db.serverDate() } });
  return { ok: true, updated: r.stats.updated };
};
