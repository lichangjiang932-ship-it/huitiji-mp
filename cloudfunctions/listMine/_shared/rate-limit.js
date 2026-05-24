// rate-limit.js: 基于云数据库的多实例可靠限频
//
// 用法：
//   const RL = require('./_shared/rate-limit');
//   const ok = await RL.allow(db, 'searchWrongs:' + openid, 60_000, 60);
//   if (!ok) return { ok:false, code:'rate_limited' };
//
// 设计：
// - 桶 = floor(now / windowMs)，每个桶一条 _id=`${key}:${bucket}`
// - 先尝试 update + where count<limit 原子 +1；命中则放行
// - 未命中 => 文档不存在 => add 一条 count=1 ；并发 add 失败时回查（同 bucket 已被别人创建）
// - exp 字段写 now + windowMs*2，可配合 TTL 索引清理
// - 任何 DB 异常都 fail-open（限频是软保护，不能因为 db 抖动把业务挂掉）
//
// 注意：rate_limit 集合需要 _id 唯一约束（_id 天然唯一），不需要 TTL 索引也能用，
//       只是会留下越来越多旧桶文档。生产部署建议加 TTL on `exp`。

const _ = (db => db && db.command)(null); // 占位，真实 _ 在调用时从 db 取

async function allow(db, key, windowMs, limit) {
  if (!db || !key || !windowMs || !limit) return true;
  try {
    const dbCmd = db.command;
    const bucket = Math.floor(Date.now() / windowMs);
    const docId = `${key}:${bucket}`;
    const expAt = Date.now() + windowMs * 2;

    // 第一次尝试：原子 +1（仅当 count < limit）
    let updated = 0;
    try {
      const r = await db.collection('rate_limit')
        .where({ _id: docId, count: dbCmd.lt(limit) })
        .update({ data: { count: dbCmd.inc(1), exp: expAt } });
      updated = (r && r.stats && r.stats.updated) || 0;
    } catch (_) { /* fall through */ }
    if (updated > 0) return true;

    // 文档可能不存在 => 尝试 add；add 失败说明已存在 => 再 update 一次
    try {
      await db.collection('rate_limit').add({
        data: { _id: docId, count: 1, exp: expAt },
      });
      return true;
    } catch (_) {
      // 已存在；说明刚被别人创建。再原子 +1 一次
      try {
        const r2 = await db.collection('rate_limit')
          .where({ _id: docId, count: dbCmd.lt(limit) })
          .update({ data: { count: dbCmd.inc(1), exp: expAt } });
        if (r2 && r2.stats && r2.stats.updated > 0) return true;
      } catch (_) { /* ignore */ }
      // 仍未拿到额度 => 已限频
      return false;
    }
  } catch (_) {
    // 任何意外 fail-open
    return true;
  }
}

module.exports = { allow };
