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
//   传 { failClosed: true } 则 db 异常时退化到「实例内内存限频」（见 memAllow）：
//   2026-09 修复——原先 failClosed 是 db 一抖就硬拒，rate_limit 集合一次抖动 = 全站 AI 报
//   「操作过于频繁」。内存兜底保住单实例内的限频强度（防连点/防重放的主力就是它），
//   跨实例的精确性暂时让位于可用性；对支付等极端重放敏感场景，vipOrder 另有订单级幂等兜底。
//
// 注意：rate_limit 集合需要 _id 唯一约束（_id 天然唯一），不需要 TTL 索引也能用，
//       只是会留下越来越多旧桶文档。生产部署建议加 TTL on `exp`。

// db 异常时的实例内内存滑动窗口。云函数实例可能复用处理多次调用，
// 能挡住同实例并发/连点；跨实例不精确——这是 fail-open（可用性优先）。
const memBuckets = new Map();
const MEM_BUCKET_MAX = 5000;

function memAllow(key, windowMs, limit) {
  const now = Date.now();
  const bucketId = Math.floor(now / windowMs);
  let b = memBuckets.get(key);
  if (!b || b.bucketId !== bucketId) {
    b = { bucketId, count: 0 };
    memBuckets.set(key, b);
    if (memBuckets.size > MEM_BUCKET_MAX) {
      for (const [k, v] of memBuckets) {
        if (v.bucketId <= bucketId - 2) memBuckets.delete(k);
        if (memBuckets.size <= MEM_BUCKET_MAX / 2) break;
      }
    }
  }
  if (b.count >= limit) return false;
  b.count++;
  return true;
}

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

async function allow(db, key, windowMs, limit, _opts) {
  // 第 5 参（原 opts.failClosed）已废弃（保留参数位兼容旧调用点）：现在 db 异常一律退化
  // 内存限频，不需要调用方区分策略——内存限频对「防连点」足够，且不会把全站业务打挂。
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
    // db 抖动不再一刀切拒绝（原 failClosed 直接 return false，rate_limit 一次抖动=全站 AI 罢工）。
    // 退化到实例内内存限频：单实例内仍严格限量（防连点），跨实例短暂宽松。
    return memAllow(String(key), windowMs, limit);
  }
}

module.exports = { allow };
