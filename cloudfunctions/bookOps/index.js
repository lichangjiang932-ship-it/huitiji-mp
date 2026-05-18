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
    // 简易排序值: 现有 books 最大 sort + 1
    const exist = await db.collection('books').where({ _openid: openid }).orderBy('sort','desc').limit(1).get();
    const nextSort = (exist.data[0] && exist.data[0].sort != null) ? exist.data[0].sort + 1 : 0;
    const r = await db.collection('books').add({
      data: {
        name, cover: cover || 'beige',
        grade: grade || '', subject: subject || '',
        subjects: Array.isArray(event.subjects) ? event.subjects : [],
        count: 0,
        sort: nextSort,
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
    const patch = { name, updatedAt: db.serverDate() };
    if (cover) patch.cover = cover;
    if (Array.isArray(event.subjects)) patch.subjects = event.subjects;
    await db.collection('books').doc(id).update({ data: patch });
    return { ok: true };
  }

  if (op === 'reorder') {
    // event.order = [id1, id2, id3, ...] 按期望顺序
    const order = Array.isArray(event.order) ? event.order : [];
    if (!order.length) return { ok: false, msg: '缺 order' };
    // 批量更新 sort
    for (let i = 0; i < order.length; i++) {
      try {
        const d = await db.collection('books').doc(order[i]).get();
        if (d.data._openid !== openid) continue;
        await db.collection('books').doc(order[i]).update({ data: { sort: i, updatedAt: db.serverDate() } });
      } catch (e) { /* skip */ }
    }
    return { ok: true, count: order.length };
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
