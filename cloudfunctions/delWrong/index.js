// delWrong: 删除一条或多条当前用户自己的错题，并清理对应云存储图片
const cloud = require('wx-server-sdk');
cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV });
const db = cloud.database();
const _ = db.command;

function cleanString(v, max = 80) {
  if (v == null || typeof v === 'object') return '';
  return String(v).slice(0, max);
}

exports.main = async (event) => {
  const openid = cloud.getWXContext().OPENID;
  if (!openid) return { ok: false, code: 'unauthenticated', msg: '未登录' };
  // P0-5: deleting 账号闸门
  try { const { assertNotDeleting } = require('./_shared/account-guard'); await assertNotDeleting(db, openid); }
  catch (e) { return { ok:false, code:e.code, msg:'账号正在注销中，请稍后重试' }; }
  const list = Array.isArray(event && event.ids)
    ? event.ids.map(x => cleanString(x)).filter(Boolean)
    : (event && event.id ? [cleanString(event.id)].filter(Boolean) : []);

  if (!list.length) return { ok: false, code: 'missing_param', msg: '缺 id/ids' };

  // 先拉取要删除的文档，拿到 imageFileID + bookId(用于后续同步计数)
  let fileIDs = [];
  const bookIdSet = new Set();
  for (let i = 0; i < list.length; i += 100) {
    const slice = list.slice(i, i + 100);
    const r = await db.collection('wrongs')
      .where({ _id: _.in(slice), _openid: openid })
      .field({ imageFileID: true, bookId: true, erasedFileID: true })
      .get();
    (r.data || []).forEach(d => {
      if (d.imageFileID) fileIDs.push(d.imageFileID);
      if (d.erasedFileID) fileIDs.push(d.erasedFileID);
      if (d.bookId) bookIdSet.add(d.bookId);
    });
  }

  let removed = 0;
  for (let i = 0; i < list.length; i += 100) {
    const slice = list.slice(i, i + 100);
    const r = await db.collection('wrongs')
      .where({ _id: _.in(slice), _openid: openid })
      .remove();
    removed += (r.stats && r.stats.removed) || 0;
  }

  // 异步清理云存储图片（失败不影响主流程）
  if (fileIDs.length) {
    for (let i = 0; i < fileIDs.length; i += 50) {
      try {
        await cloud.deleteFile({ fileList: fileIDs.slice(i, i + 50) });
      } catch (e) { /* 忽略清理失败 */ }
    }
  }

  // 同步受影响本子的 count（仅处理本次删除涉及的 bookIds）
  for (const bookId of bookIdSet) {
    try {
      const c = await db.collection('wrongs').where({ bookId, _openid: openid }).count();
      await db.collection('books').doc(bookId).update({ data: { count: c.total } });
    } catch (e) { /* 忽略 */ }
  }

  return { ok: true, removed };
};
