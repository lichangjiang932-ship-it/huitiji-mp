// owner.js: ownership 校验通用封装（云函数共享版本）
//
// 用法：
//   const { assertOwner } = require('./_shared/owner');
//   const { ok, doc } = await assertOwner(db, 'wrongs', id, openid);
//   if (!ok) return { ok: false, msg: '无权限或不存在' };

async function getOwnedDoc(db, collection, docId, openid) {
  if (!docId || !openid) return { ok: false, doc: null };
  try {
    const r = await db.collection(collection).doc(docId).get();
    const data = r && r.data;
    if (!data) return { ok: false, doc: null };
    if (data._openid !== openid) return { ok: false, doc: null };
    return { ok: true, doc: data };
  } catch (_) {
    return { ok: false, doc: null };
  }
}

async function assertOwner(db, collection, docId, openid) {
  return getOwnedDoc(db, collection, docId, openid);
}

module.exports = { getOwnedDoc, assertOwner };
