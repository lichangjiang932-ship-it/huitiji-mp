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

  // 先拉取要删除的文档，拿到 imageFileID + bookId(用于后续同步计数) + 实际归属的 ids
  let fileIDs = [];
  const ownedIds = [];                 // 确属本人、将被删除的 wrongId（用于清 papers 悬空引用）
  const bookRemovedCount = new Map();  // bookId -> 本次删除涉及的题数（用于原子计数）
  for (let i = 0; i < list.length; i += 100) {
    const slice = list.slice(i, i + 100);
    const r = await db.collection('wrongs')
      .where({ _id: _.in(slice), _openid: openid })
      .field({ imageFileID: true, bookId: true, erasedFileID: true })
      .get();
    (r.data || []).forEach(d => {
      ownedIds.push(d._id);
      if (d.imageFileID) fileIDs.push(d.imageFileID);
      if (d.erasedFileID) fileIDs.push(d.erasedFileID);
      if (d.bookId) bookRemovedCount.set(d.bookId, (bookRemovedCount.get(d.bookId) || 0) + 1);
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

  // P0: 清理 papers.wrongIds 悬空引用。
  // papers.wrongIds 是硬引用，删题后若不清，generatePaper 用 _.in() lookup 会静默丢失被删 id，
  // 用户拿到的 PDF 比组卷时少题，极端情况整卷空白。
  // 用原子 pull + count inc 保证并发安全；标 staleVersion 让 print 页提示重新生成已导出的 PDF。
  for (const id of ownedIds) {
    try {
      await db.collection('papers')
        .where({ _openid: openid, wrongIds: id })
        .update({ data: { wrongIds: _.pull(id), count: _.inc(-1), staleVersion: true, updatedAt: db.serverDate() } });
    } catch (e) { /* 清理悬空引用失败不阻断删题主流程 */ }
  }

  // 同步受影响本子的 count：原子 inc(-n)，count 不足时回退重算（自愈且不为负）。
  for (const [bookId, n] of bookRemovedCount) {
    try {
      const r = await db.collection('books').doc(bookId)
        .where({ count: _.gte(n) })
        .update({ data: { count: _.inc(-n) } });
      if (!r || !r.stats || !r.stats.updated) {
        // count 漂移（< n 或字段缺失）：从源头重算，钳到 ≥0
        const c = await db.collection('wrongs').where({ bookId, _openid: openid }).count();
        await db.collection('books').doc(bookId).update({ data: { count: Math.max(0, (c && c.total) || 0) } });
      }
    } catch (e) { /* 忽略计数同步失败 */ }
  }

  return { ok: true, removed };
};
