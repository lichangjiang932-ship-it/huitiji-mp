// delWrong: 删除一条或多条当前用户自己的错题
const cloud = require('wx-server-sdk');
cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV });
const db = cloud.database();
const _ = db.command;

exports.main = async (event) => {
  const openid = cloud.getWXContext().OPENID;
  const list = Array.isArray(event && event.ids)
    ? event.ids.filter(Boolean)
    : (event && event.id ? [event.id] : []);

  if (!list.length) return { ok: false, msg: '缺 id/ids' };

  let removed = 0;
  for (let i = 0; i < list.length; i += 100) {
    const slice = list.slice(i, i + 100);
    const r = await db.collection('wrongs')
      .where({ _id: _.in(slice), _openid: openid })
      .remove();
    removed += (r.stats && r.stats.removed) || 0;
  }

  return { ok: true, removed };
};
