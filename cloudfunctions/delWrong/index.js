// delWrong: 单删 / 批量删
const cloud = require('wx-server-sdk');
cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV });
const db = cloud.database();
const _ = db.command;

exports.main = async (event) => {
  const { id, ids } = event;
  const openid = cloud.getWXContext().OPENID;
  const all = ids && ids.length ? ids : (id ? [id] : []);
  if (!all.length) return { ok: false, msg: '缺 id/ids' };

  // 只允许删自己的
  const r = await db.collection('wrongs')
    .where({ _id: _.in(all), _openid: openid })
    .remove();
  return { ok: true, deleted: r.stats.removed };
};
