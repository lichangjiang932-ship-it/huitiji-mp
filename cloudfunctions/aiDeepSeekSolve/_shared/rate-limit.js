// rate-limit.js: 基于云数据库的多实例可靠限频
//
// 用法：
//   const RL = require('./_shared/rate-limit');
//   const ok = await RL.allow(db, 'searchWrongs:' + openid, 60_000, 60);
//   if (!ok) return { ok:false, code:'rate_limited' };
//   // 高成本操作（AI / 注销 / 支付）：db 抖动时必须拒，不能白送算力/钱
//   const ok2 = await RL.allow(db, 'aiAnalyze:' + openid, 60_000, 10, { failClosed: true });
//
// 设计：
// - 滑动窗口（2 个半窗子桶加权）：把 windowMs 切成两个 windowMs/2 的子桶，
//   判定额度 = 当前子桶计数 + 上一子桶计数 × 上一子桶剩余权重。
//   固定窗口在边界处允许 2×limit（窗口末发 limit 次 + 下个窗口初再 limit 次），
//   加权后跨边界的旧计数仍然算数，把突发峰值压回 ~limit。
// - 每个子桶一条 _id=`${key}:${subBucket}`；先 update + where count<limit 原子 +1，
//   未命中 => 文档不存在 => add 一条 count=1；并发 add 失败时回查。
// - exp 字段写 now + windowMs*2，可配合 TTL 索引清理
// - 默认任何 DB 异常 fail-open（限频是软保护，db 抖动不该把业务挂掉）；
//   传 { failClosed: true } 则 db 异常时返回 false，用于「放行成本远高于误拒」的操作。
//
// 注意：rate_limit 集合需要 _id 唯一约束（_id 天然唯一），不需要 TTL 索引也能用，
//       只是会留下越来越多旧桶文档。生产部署建议加 TTL on `exp`。

// 读一个子桶的当前计数（滑动窗口需要上一子桶的量来加权）。读失败返回 null 由调用方决定策略。
async function readCount(db, docId) {
  try {
    const doc = await db.collection('rate_limit').doc(docId).get();
    const data = doc && doc.data;
    if (!data) return 0;
    return Number(data.count) || 0;
  } catch (_) {
    // doc 不存在也走这里（SDK 对缺失文档抛错），当 0 处理
    return 0;
  }
}

// 尝试在指定子桶原子 +1（仅当 count < effectiveLimit）。返回是否拿到额度。
async function tryConsume(db, docId, openid, keyName, effectiveLimit, expAt) {
  const dbCmd = db.command;
  let updated = 0;
  try {
    const r = await db.collection('rate_limit')
      .where({ _id: docId, count: dbCmd.lt(effectiveLimit) })
      .update({ data: { count: dbCmd.inc(1), exp: expAt, _openid: openid, key: keyName } });
    updated = (r && r.stats && r.stats.updated) || 0;
  } catch (_) { /* fall through 到 add 分支 */ }
  if (updated > 0) return true;

  // 文档可能不存在 => 尝试 add；add 失败说明已存在 => 再 update 一次
  try {
    await db.collection('rate_limit').add({
      data: { _id: docId, _openid: openid, key: keyName, count: 1, exp: expAt },
    });
    return true;
  } catch (_) {
    // add 失败的正常原因是 _id 已存在（并发下另一实例刚建好桶）→ 回到 update 再试一次。
    // 这一次不能吞异常：吞了就分不清「额度用尽」和「db 挂了」，
    // 上层的 failClosed/fail-open 策略会全部退化成 fail-closed。异常必须冒泡给 allow() 判。
    const r2 = await db.collection('rate_limit')
      .where({ _id: docId, count: dbCmd.lt(effectiveLimit) })
      .update({ data: { count: dbCmd.inc(1), exp: expAt, _openid: openid, key: keyName } });
    return !!(r2 && r2.stats && r2.stats.updated > 0);
  }
}

async function allow(db, key, windowMs, limit, opts) {
  const failClosed = !!(opts && opts.failClosed);
  if (!db || !key || !windowMs || !limit) return true;
  try {
    const now = Date.now();
    // 滑动窗口：子桶宽度 = 半个窗口，判定时把上一子桶按剩余时间加权计入。
    const subMs = Math.max(1, Math.floor(windowMs / 2));
    const sub = Math.floor(now / subMs);
    // 所有调用 key 均以 :<openid> 结尾。显式落 owner 让注销可清理，避免 _id 中仍永久残留 openid。
    const openid = String(key).slice(String(key).lastIndexOf(':') + 1);
    const keyName = String(key).slice(0, String(key).lastIndexOf(':'));
    const expAt = now + windowMs * 2;
    const curId = `${key}:${sub}`;
    const prevId = `${key}:${sub - 1}`;

    // 上一子桶的加权残留：子桶内已过去的比例越大，旧计数权重越小。
    const elapsedInSub = now - sub * subMs;
    const prevWeight = 1 - elapsedInSub / subMs;
    const prevCount = await readCount(db, prevId);
    const carried = Math.floor(prevCount * prevWeight);

    // 当前子桶可用额度 = limit - 加权残留。残留已占满则直接拒。
    const effectiveLimit = limit - carried;
    if (effectiveLimit <= 0) return false;

    return await tryConsume(db, curId, openid, keyName, effectiveLimit, expAt);
  } catch (_) {
    // 高成本操作 fail-closed：db 抖动时宁可误拒，也不白送 AI 算力 / 放过支付重放。
    return !failClosed;
  }
}

module.exports = { allow };
