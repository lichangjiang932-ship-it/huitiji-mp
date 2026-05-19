// markRead: 消息已读
const cloud = require('wx-server-sdk');
cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV });
const db = cloud.database();
const _ = db.command;

exports.main = async (event) => {
  const { id, ids, all } = event;
  const openid = cloud.getWXContext().OPENID;
  if (!openid) return { ok: false, msg: '未登录' };

  if (all) {
    const r = await db.collection('messages')
      .where({ _openid: openid, read: false })
      .update({ data: { read: true, readAt: db.serverDate() } });
    return { ok: true, updated: (r.stats && r.stats.updated) || 0 };
  }

  const rawList = ids && ids.length ? ids : (id ? [id] : []);
  // 过滤本地 mock id（m1/m2/m3 等以 'm' 开头且非云端 _id 格式）
  const list = rawList.filter(x => typeof x === 'string' && x.length >= 16);
  if (!rawList.length) return { ok: false, msg: '缺 id/ids/all' };
  if (!list.length) return { ok: true, updated: 0, skipped: rawList.length };

  const r = await db.collection('messages')
    .where({ _id: _.in(list), _openid: openid })
    .update({ data: { read: true, readAt: db.serverDate() } });
  return { ok: true, updated: (r.stats && r.stats.updated) || 0 };
};
