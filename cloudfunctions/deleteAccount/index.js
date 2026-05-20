// deleteAccount: 注销账号，级联删除该用户的云端数据 + 云存储图片
const cloud = require('wx-server-sdk');
cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV });
const db = cloud.database();
const _ = db.command;

// 删一个集合的所有 _openid 数据
async function deleteBatch(collectionName, whereCond, maxLoop = 100) {
  let total = 0;
  let guard = 0;
  while (guard++ < maxLoop) {
    const r = await db.collection(collectionName).where(whereCond).limit(1000).get();
    const docs = r.data || [];
    if (!docs.length) break;
    const rm = await db.collection(collectionName).where({ _id: _.in(docs.map(d => d._id)) }).remove();
    total += (rm.stats && rm.stats.removed) || 0;
  }
  return total;
}

// 先把 wrongs 里的 imageFileID 全收集起来再删
async function collectFileIDs(openid) {
  const ids = [];
  let skip = 0;
  while (skip < 100000) {
    const r = await db.collection('wrongs')
      .where({ _openid: openid })
      .field({ imageFileID: true, erasedFileID: true })
      .skip(skip)
      .limit(1000)
      .get();
    const batch = r.data || [];
    if (!batch.length) break;
    batch.forEach(d => {
      if (d.imageFileID) ids.push(d.imageFileID);
      if (d.erasedFileID) ids.push(d.erasedFileID);
    });
    if (batch.length < 1000) break;
    skip += batch.length;
  }
  // papers.exportFileID: generatePaper 上传的试卷 HTML，注销时同步清云存储避免残留
  skip = 0;
  while (skip < 100000) {
    const r = await db.collection('papers')
      .where({ _openid: openid })
      .field({ exportFileID: true })
      .skip(skip)
      .limit(1000)
      .get();
    const batch = r.data || [];
    if (!batch.length) break;
    batch.forEach(d => { if (d.exportFileID) ids.push(d.exportFileID); });
    if (batch.length < 1000) break;
    skip += batch.length;
  }
  return ids;
}

exports.main = async () => {
  const openid = cloud.getWXContext().OPENID;
  if (!openid) return { ok: false, msg: '未登录' };

  // 1. 先收集云存储文件（删数据库前必须先拿）
  const fileIDs = await collectFileIDs(openid);

  // 2. 删数据库
  const wrongs = await deleteBatch('wrongs', { _openid: openid });
  const books = await deleteBatch('books', { _openid: openid });
  const papers = await deleteBatch('papers', { _openid: openid });
  const messages = await deleteBatch('messages', { _openid: openid });
  const vipOrders = await deleteBatch('vipOrders', { _openid: openid });

  // 3. 删 users 档案
  const ur = await db.collection('users').where({ _openid: openid }).limit(1).get();
  if (ur.data && ur.data.length) {
    await db.collection('users').doc(ur.data[0]._id).remove();
  }

  // 4. 删云存储文件（deleteFile 上限 50/次）
  let storageDeleted = 0;
  for (let i = 0; i < fileIDs.length; i += 50) {
    const slice = fileIDs.slice(i, i + 50);
    try {
      const dr = await cloud.deleteFile({ fileList: slice });
      (dr.fileList || []).forEach(f => { if (f.status === 0) storageDeleted++; });
    } catch (e) { /* 忽略, 不影响主链 */ }
  }

  return {
    ok: true,
    deleted: { wrongs, books, papers, messages, vipOrders, storage: storageDeleted }
  };
};
