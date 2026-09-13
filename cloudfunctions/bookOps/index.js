// bookOps: 错题本增/删/改名 + 计数同步
const cloud = require('wx-server-sdk');
cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV });
const db = cloud.database();
const _ = db.command;

const { normalizeGradeMeta } = require('./_shared/grade');
const RL = require('./_shared/rate-limit');
const { isOwnedPathStrict } = require('./_shared/path-guard');

function cleanString(v, max = 100) {
  if (v == null) return '';
  return String(v).slice(0, max);
}

function cleanStringArray(v, maxItems = 30, maxLen = 50) {
  if (!Array.isArray(v)) return [];
  return v
    .filter(x => x != null && typeof x !== 'object')
    .map(x => cleanString(x, maxLen))
    .filter(Boolean)
    .slice(0, maxItems);
}

exports.main = async (event) => {
  event = event || {};
  const op = cleanString(event.op, 30);
  const openid = cloud.getWXContext().OPENID;
  if (!openid) return { ok: false, code: 'unauthenticated', msg: '未登录' };

  // P0-5: deleting 账号闸门（读操作不拦，仅拦写）
  const isWriteOp = op !== 'list' && op !== 'get';
  if (isWriteOp) {
    const _agBlocked = await require('./_shared/account-guard').guardNotDeleting(db, openid);
    if (_agBlocked) return _agBlocked;
  }
  // 2026-06-12 全功能 VIP 门禁（新用户 3 天试用）：建本/改名/排序属功能操作；
  // del（数据删除权）/ syncCount（系统校准）/ 读操作保持免费
  if (op === 'add' || op === 'rename' || op === 'reorder') {
    const vipGate = await require('./_shared/vip-gate').requireVipOrTrial(db, openid);
    if (vipGate) return vipGate;
  }
  const id = cleanString(event.id, 80);
  const name = cleanString(event.name, 80);
  const cover = cleanString(event.cover, 40);
  // 图片封面 fileID (cloud://...) 长度 100+, 单独字段
  const coverImage = cleanString(event.coverImage, 300);
  const grade = cleanString(event.grade, 40);
  const term = cleanString(event.term, 20);
  const subject = cleanString(event.subject, 40);
  const hasSubject = Object.prototype.hasOwnProperty.call(event, 'subject');
  const hasGrade = Object.prototype.hasOwnProperty.call(event, 'grade');
  const hasTerm = Object.prototype.hasOwnProperty.call(event, 'term');

  if (op === 'add') {
    if (!name) return { ok: false, code: 'missing_param', msg: '缺 name' };
    const gradeMeta = normalizeGradeMeta(grade, term);
    // 三元 key 去重: (name, subject, grade) 完全一致才复用旧本，
    // 避免跨年级/跨学科同名本互相覆盖
    const dupQuery = {
      _openid: openid,
      name,
      subject: subject || '',
      grade: gradeMeta.grade || ''
    };
    const dup = await db.collection('books').where(dupQuery).limit(5).get();
    const reusable = (dup.data || []).find(book => book.deleting !== true);
    if (reusable) {
      // 同名服用时把新传入的 subjects 合并进去，避免同名本子缺学科使筛选漏题
      const existed = reusable;
      const incoming = cleanStringArray(event.subjects);
      if (incoming.length) {
        const merged = Array.from(new Set([...(existed.subjects || []), ...incoming]));
        if (merged.length !== (existed.subjects || []).length) {
          try {
            await db.collection('books').doc(existed._id).update({
              data: { subjects: merged, updatedAt: db.serverDate() }
            });
          } catch (_) { /* 不阻断主链路 */ }
        }
      }
      return { ok: true, _id: existed._id, reused: true };
    }
    // 先拉本人所有 books 算下一个 sort (兼容老数据无 sort 字段)
    const ownAll = await db.collection('books').where({ _openid: openid }).field({ sort: true }).get();
    // P7: 限制本人 books 总数 200，防恶意脚本炸集合
    if ((ownAll.data || []).length >= 200) {
      return { ok: false, code: 'papers_over_limit', msg: '本子数量已达上限 (200)，请清理后重试' };
    }
    let maxSort = -1;
    (ownAll.data || []).forEach(x => {
      if (typeof x.sort === 'number' && x.sort > maxSort) maxSort = x.sort;
    });
    // coverImage 是客户端可传的 fileID：入库前校验归属，防把他人 fileID 记到本人档案
    if (coverImage && !isOwnedPathStrict(coverImage, openid)) {
      return { ok: false, code: 'permission_denied', msg: '封面图片无权限' };
    }
    const nextSort = maxSort + 1;
    const r = await db.collection('books').add({
      data: {
        _openid: openid,
        name, cover: cover || 'beige',
        coverImage: coverImage || '',
        grade: gradeMeta.grade,
        gradeBase: gradeMeta.gradeBase,
        term: gradeMeta.term,
        subject: subject || '',
        subjects: cleanStringArray(event.subjects),
        count: 0,
        sort: nextSort,
        createdAt: db.serverDate(),
        updatedAt: db.serverDate()
      }
    });
    return { ok: true, _id: r._id };
  }

  if (op === 'del') {
    if (!id) return { ok: false, code: 'missing_param', msg: '缺 id' };
    const own = await db.collection('books')
      .where({ _id: id, _openid: openid })
      .limit(1)
      .get();
    if (!own.data || !own.data.length) {
      return { ok: false, code: 'permission_denied', msg: '本子不存在或无权限' };
    }
    // 先保留可重试的 book 文档并标记 deleting；addWrong/moveWrong 会拒绝再写入该本。
    const marked = await db.collection('books')
      .where({ _id: id, _openid: openid })
      .update({ data: { deleting: true, deletingAt: db.serverDate(), updatedAt: db.serverDate() } });
    if (!marked || !marked.stats || !marked.stats.updated) {
      return { ok: false, code: 'book_delete_failed', msg: '删除准备失败，请重试' };
    }
    // where update 单次最多处理一批，循环到 0；任一批失败时保留 book，下一次 del 可续跑。
    let cleanupComplete = false;
    try {
      for (let guard = 0; guard < 100; guard++) {
        const result = await db.collection('wrongs')
          .where({ bookId: id, _openid: openid })
          .update({ data: { bookId: '', updatedAt: db.serverDate() } });
        const updated = (result && result.stats && result.stats.updated) || 0;
        if (updated === 0) {
          cleanupComplete = true;
          break;
        }
      }
    } catch (e) {
      return { ok: false, code: 'book_cleanup_failed', msg: '错题归档未完成，请重试' };
    }
    if (!cleanupComplete) {
      return { ok: false, code: 'book_cleanup_incomplete', msg: '错题较多，请再次重试删除' };
    }
    const dr = await db.collection('books')
      .where({ _id: id, _openid: openid, deleting: true })
      .remove();
    const removed = (dr && dr.stats && dr.stats.removed) || 0;
    if (removed === 0) return { ok: false, code: 'book_delete_failed', msg: '删除收尾失败，请重试' };
    return { ok: true };
  }

  if (op === 'rename') {
    if (!id || !name) return { ok: false, code: 'missing_param', msg: '缺 id/name' };
    // 读旧本以取 subject/grade 默认值（用于同名三元冲突检查）；
    // 真正的归属保障在末尾 where({_id, _openid}).update 一步原子完成，
    // 命中 0 行即「本子不存在或无权限」，避免「先 get、再 update」之间归属被并发改的窗口。
    let oldDoc = null;
    try {
      const q = await db.collection('books').where({ _id: id, _openid: openid }).limit(1).get();
      oldDoc = (q.data || [])[0] || null;
    } catch (e) { oldDoc = null; }
    if (!oldDoc) return { ok: false, code: 'permission_denied', msg: '本子不存在或无权限' };
    if (oldDoc.deleting) return { ok: false, code: 'book_deleting', msg: '本子正在删除，请稍后重试' };
    const patch = { name, updatedAt: db.serverDate() };
    if (cover) patch.cover = cover;
    if (Object.prototype.hasOwnProperty.call(event, 'coverImage')) {
      // 归属校验：空串=清空放行；非空必须是本人的云存储 fileID（严格段匹配）
      if (coverImage && !isOwnedPathStrict(coverImage, openid)) {
        return { ok: false, code: 'permission_denied', msg: '封面图片无权限' };
      }
      patch.coverImage = coverImage;
    }
    if (hasSubject) patch.subject = subject || '';
    if (hasGrade || hasTerm) {
      const gradeMeta = normalizeGradeMeta(grade, term);
      patch.grade = gradeMeta.grade;
      patch.gradeBase = gradeMeta.gradeBase;
      patch.term = gradeMeta.term;
    }
    if (Array.isArray(event.subjects)) patch.subjects = cleanStringArray(event.subjects);
    // 重名三元冲突检查: (name, subject, grade) 与其他本重复则拒绝
    const finalSubject = hasSubject ? (subject || '') : (oldDoc.subject || '');
    const finalGrade = (hasGrade || hasTerm) ? (patch.grade || '') : (oldDoc.grade || '');
    const conflict = await db.collection('books').where({
      _openid: openid, name, subject: finalSubject, grade: finalGrade,
      _id: _.neq(id)
    }).limit(1).get();
    if (conflict.data && conflict.data.length) {
      return { ok: false, code: 'invalid_param', msg: '已存在同名同学科同年级的本子' };
    }
    const ur = await db.collection('books')
      .where({ _id: id, _openid: openid })
      .update({ data: patch });
    if (((ur && ur.stats && ur.stats.updated) || 0) === 0) {
      return { ok: false, code: 'permission_denied', msg: '本子不存在或无权限' };
    }
    return { ok: true };
  }

  if (op === 'reorder') {
    // event.order = [id1, id2, id3, ...] 按期望顺序
    let order = cleanStringArray(event.order, 200, 80);
    // C3: 入口去重
    order = [...new Set(order)];
    if (!order.length) return { ok: false, code: 'missing_param', msg: '缺 order' };

    // C3 + P1-2: 用户级 10s 限频（防点击拖拽狂刷 × 价平5000+ writes）
    // 双重防护：rate_limit 桶（多实例安全）+ users.lastReorderAt（提供 retryAfter UX）
    const rlOk = await RL.allow(db, 'bookOps:reorder:' + openid, 10_000, 1);
    if (!rlOk) return { ok: false, code: 'rate_limited', msg: '操作过于频繁，请稍后重试', retryAfter: 10 };
    try {
      const userQ = await db.collection('users').where({ _openid: openid }).limit(1).get();
      const userDoc = (userQ.data || [])[0];
      const now = Date.now();
      if (userDoc && userDoc.lastReorderAt && now - userDoc.lastReorderAt < 10000) {
        return { ok: false, code: 'rate_limited', msg: '操作过于频繁，请稍后重试', retryAfter: Math.ceil((10000 - (now - userDoc.lastReorderAt)) / 1000) };
      }
      if (userDoc) {
        await db.collection('users').doc(userDoc._id).update({ data: { lastReorderAt: now } }).catch(() => {});
      }
    } catch (_) { /* users 文档不存在不阻断 */ }

    // 一次拉本人所有 books 做归属校验 + diff，避免 N 次 doc.get 和重复写
    const own = await db.collection('books').where({ _openid: openid }).field({ _id: true, sort: true }).get();
    const currentSort = new Map();
    (own.data || []).forEach(b => currentSort.set(b._id, typeof b.sort === 'number' ? b.sort : -1));
    // C3: 只 update 位置真正变化的
    const diffs = [];
    order.forEach((id, i) => {
      if (!currentSort.has(id)) return;
      if (currentSort.get(id) !== i) diffs.push({ id, i });
    });
    await Promise.all(diffs.map(({ id, i }) =>
      db.collection('books').doc(id).update({
        data: { sort: i, updatedAt: db.serverDate() }
      }).catch(() => null)
    ));
    return { ok: true, count: diffs.length, total: order.length };
  }

  if (op === 'syncCount') {
    // 重算所有本子的 count（上限 1000 条，超出的分批）
    let allBooks = [];
    let skip = 0;
    while (skip < 10000) {
      const batch = await db.collection('books').where({ _openid: openid }).skip(skip).limit(1000).get();
      const docs = batch.data || [];
      if (!docs.length) break;
      allBooks.push(...docs);
      skip += docs.length;
    }
    // 并发重算：原来逐本 count→update 串行 = 2N 次往返（100 本 = 200 次）。
    // 改成限流 5 并发，桶内单本仍 count 完再 update（有依赖），桶之间并行。
    const CONC = 5;
    for (let i = 0; i < allBooks.length; i += CONC) {
      const slice = allBooks.slice(i, i + CONC);
      await Promise.all(slice.map(async (b) => {
        try {
          const c = await db.collection('wrongs').where({ bookId: b._id, _openid: openid }).count();
          await db.collection('books').doc(b._id).update({ data: { count: c.total } });
        } catch (e) { /* 单本失败不影响其它本 */ }
      }));
    }
    return { ok: true, synced: allBooks.length };
  }

  return { ok: false, code: 'invalid_param', msg: '未知 op' };
};
