// deleteAccount: 注销账号，级联删除该用户的云端数据
const cloud = require('wx-server-sdk');
cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV });
const db = cloud.database();
const _ = db.command;

async function deleteBatch(collectionName, whereCond, maxLoop = 100) {
  let total = 0;
  let guard = 0;
  while (guard++ < maxLoop) {
    const r = await db.collection(collectionName).where(whereCond).limit(1000).get();
    const docs = r.data || [];
    if (!docs.length) break;
    // 微信云开发 remove 支持 where，但上限 1000 条/次
    const rm = await db.collection(collectionName).where({ _id: _.in(docs.map(d => d._id)) }).remove();
    total += (rm.stats && rm.stats.removed) || 0;
  }
  return total;
}

exports.main = async (event) => {
  const openid = cloud.getWXContext().OPENID;
  if (!openid) return { ok: false, msg: '未登录' };

  // 删除各集合数据
  const wrongs = await deleteBatch('wrongs', { _openid: openid });
  const books = await deleteBatch('books', { _openid: openid });
  const papers = await deleteBatch('papers', { _openid: openid });
  const messages = await deleteBatch('messages', { _openid: openid });
  const vipOrders = await deleteBatch('vipOrders', { _openid: openid });

  // 删除用户档案
  const ur = await db.collection('users').where({ _openid: openid }).limit(1).get();
  if (ur.data && ur.data.length) {
    await db.collection('users').doc(ur.data[0]._id).remove();
  }

  return {
    ok: true,
    deleted: { wrongs, books, papers, messages, vipOrders }
  };
};
