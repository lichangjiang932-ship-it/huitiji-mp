// markRead: 消息已读
const cloud = require('wx-server-sdk');
cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV });
const db = cloud.database();
const _ = db.command;
const RL = require('./_shared/rate-limit');
const { assertNotDeleting } = require('./_shared/account-guard');

exports.main = async (event) => {
  const { id, ids, all } = event;
  const openid = cloud.getWXContext().OPENID;
  if (!openid) return { ok: false, code: 'unauthenticated', msg: '未登录' };

  // 注销闸门：与全站写操作一律过 account-guard 口径一致，注销中拒绝写 messages.read。
  try { await assertNotDeleting(db, openid); }
  catch (e) { return { ok: false, code: e.code, msg: '账号正在注销中，请稍后重试' }; }

  // P1-7: 1s 内读写绿灯最大5次，防微信消息中心狂点刷 update
  const rlOk = await RL.allow(db, 'markRead:' + openid, 1000, 5);
  if (!rlOk) return { ok: false, code: 'rate_limited', msg: '操作过于频繁' };

  if (all) {
    const r = await db.collection('messages')
      .where({ _openid: openid, read: false })
      .update({ data: { read: true, readAt: db.serverDate() } });
    return { ok: true, updated: (r.stats && r.stats.updated) || 0 };
  }

  const rawList = ids && ids.length ? ids : (id ? [id] : []);
  // 过滤本地 mock id（m1/m2/m3 等以 'm' 开头且非云端 _id 格式）
  const list = rawList.filter(x => typeof x === 'string' && x.length >= 16);
  if (!rawList.length) return { ok: false, code: 'missing_param', msg: '缺 id/ids/all' };
  if (!list.length) return { ok: true, updated: 0, skipped: rawList.length };

  const r = await db.collection('messages')
    .where({ _id: _.in(list), _openid: openid })
    .update({ data: { read: true, readAt: db.serverDate() } });
  return { ok: true, updated: (r.stats && r.stats.updated) || 0 };
};
