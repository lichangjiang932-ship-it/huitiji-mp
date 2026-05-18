// bookOps: 错题本增/删/改名 + 计数同步
const cloud = require('wx-server-sdk');
cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV });
const db = cloud.database();
const _ = db.command;

exports.main = async (event) => {
  const { op, id, name, cover, grade, subject } = event;
  const openid = cloud.getWXContext().OPENID;

  if (op === 'add') {
    if (!name) return { ok: false, msg: '缺 name' };
    const r = await db.collection('books').add({
      data: {
        name, cover: cover || 'beige',
        grade: grade || '', subject: subject || '',
        count: 0,
        createdAt: db.serverDate(),
        updatedAt: db.serverDate()
      }
    });
    return { ok: true, _id: r._id };
  }

  if (op === 'del') {
    if (!id) return { ok: false, msg: '缺 id' };
    // 校验归属
    try {
      const d = await db.collection('books').doc(id).get();
      if (d.data._openid !== openid) return { ok: false, msg: '无权限' };
    } catch (e) { return { ok: false, msg: '本子不存在' }; }
    // 软处理: 把本里的错题 bookId 改为 'all'
    await db.collection('wrongs')
      .where({ bookId: id, _openid: openid })
      .update({ data: { bookId: 'all' } });
    await db.collection('books').doc(id).remove();
    return { ok: true };
  }

  if (op === 'rename') {
    if (!id || !name) return { ok: false, msg: '缺 id/name' };
    await db.collection('books').doc(id).update({
      data: { name, updatedAt: db.serverDate() }
    });
    return { ok: true };
  }

  if (op === 'syncCount') {
    // 重算所有本子的 count
    const books = await db.collection('books').where({ _openid: openid }).get();
    for (const b of books.data) {
      const c = await db.collection('wrongs').where({ bookId: b._id, _openid: openid }).count();
      await db.collection('books').doc(b._id).update({ data: { count: c.total } });
    }
    return { ok: true, synced: books.data.length };
  }

  return { ok: false, msg: '未知 op' };
};
