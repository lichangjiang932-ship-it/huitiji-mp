// book-count.js: books.count 增量维护的可观测封装 + 校准路径
//
// 背景：addWrong / delWrong / moveWrong 都用 `count: _.inc(±n)` 增量维护 books.count。
// 原来这些 inc 全部包在 `catch (e) {}` 里静默吞——inc 失败时 count 与真实错题数长期漂移，
// 而且没有任何信号能让运维发现（用户只会看到「本子显示 3 道，点进去 5 道」）。
//
// 本模块做两件事：
//   1. applyDelta: inc 失败/命中 0 行时，落一条 error_log(type:'book_count_drift') 让漂移可观测，
//      并尽力就地重算自愈（复用 recount）。主链路永不因计数失败而失败。
//   2. recount: 从 wrongs 按 owner 重算单个本子的真值——与 bookOps.syncCount 同一口径，
//      供 applyDelta 自愈和外部校准调用复用。
//
// 用法：
//   const BC = require('./_shared/book-count');
//   await BC.applyDelta(db, { bookId, openid, delta: 1, source: 'addWrong' });

const Log = require('./log');
const EL = require('./error-log');

// 落漂移日志。日志本身失败不能反过来把业务打挂，故内部全吞并降级到 Log.warn。
async function logDrift(db, { openid, bookId, delta, source, reason, error }) {
  // EL.write 内部已 try/catch + TTL + 脱敏，永不抛
  const ok = await EL.write(db, {
    openid,
    type: 'book_count_drift',
    error,
    extra: {
      source: String(source || ''),
      bookId: String(bookId || ''),
      delta: Number(delta) || 0,
      reason: String(reason || '')
    }
  });
  if (!ok) Log.warn('[book-count] drift log failed', source, bookId);
}

// 从 wrongs 重算指定本子的真实题数并写回。where 双带 _openid：跨 owner 时 total=0 → 写 0，
// 等同 no-op，不会让攻击者借重算篡改他人本子。返回写入的真值，失败返回 null。
async function recount(db, bookId, openid) {
  try {
    const c = await db.collection('wrongs').where({ bookId, _openid: openid }).count();
    const total = Math.max(0, (c && c.total) || 0);
    await db.collection('books')
      .where({ _id: bookId, _openid: openid })
      .update({ data: { count: total } });
    return total;
  } catch (e) {
    return null;
  }
}

// 原子 inc books.count，失败即可观测 + 尽力自愈。永远 resolve，不抛。
// 返回 { ok, drifted, recounted } —— 调用方一般不需要判，主要给测试与排障看。
async function applyDelta(db, { bookId, openid, delta, source, guardNonNegative }) {
  if (!db || !bookId || !openid || !delta) return { ok: true, skipped: true };
  const _ = db.command;
  try {
    // 减法时可要求 count >= |delta|，避免把 count 打成负数（delWrong 的既有语义）。
    const where = { _id: bookId, _openid: openid };
    if (guardNonNegative && delta < 0) where.count = _.gte(-delta);
    const r = await db.collection('books').where(where).update({ data: { count: _.inc(delta) } });
    if (r && r.stats && r.stats.updated > 0) return { ok: true, drifted: false };

    // 命中 0 行：count 字段缺失 / 已漂移到不满足 guard / 本子不属于该用户。
    // 前两种要自愈，第三种 recount 天然是 no-op。
    await logDrift(db, { openid, bookId, delta, source, reason: 'update_matched_zero' });
    const recounted = await recount(db, bookId, openid);
    return { ok: true, drifted: true, recounted };
  } catch (e) {
    await logDrift(db, { openid, bookId, delta, source, reason: 'update_threw', error: e });
    const recounted = await recount(db, bookId, openid);
    return { ok: false, drifted: true, recounted };
  }
}

module.exports = { applyDelta, recount, logDrift };
