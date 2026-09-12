// quota.js: 配额原子化工具（云函数共享版本 —— 全仓唯一实现）
//
// 2026-07 合并：aiAnalyzeWrong 曾内嵌一份逐字重复的 chargeQuota（事务 + 条件 update 双路径），
// 两份实现漂移风险高（改一处漏一处）。现在 aiAnalyzeWrong.chargeQuota 只负责算 tier/limit，
// 原子扣减一律走本函数。为兼容既有数据，AI 桶通过 docId/dateKey 保留原来的 key 命名（无需迁移）。
//
// 用法：
//   const { chargeDailyQuota } = require('./_shared/quota');
//   const r = await chargeDailyQuota(db, { openid, key: 'ai', limit: isVip ? 200 : 20 });
//   if (!r.ok) return { ok: false, msg: r.msg };
//
// 可选覆盖（AI 桶用）：
//   docId        自定义文档 _id（默认 `${openid}_${key}_${today}`）
//   dateKey      自定义 date 字段值（默认 `${key}_${today}`）
//   overLimitMsg 自定义超额文案

const Log = require('./log');
const EL = require('./error-log');
const { cnDayKey } = require('./day-key');

async function chargeDailyQuota(db, { openid, key, limit, collection = 'ai_quota',
  docId, dateKey: dateKeyOverride, overLimitMsg }) {
  if (!openid) return { ok: false, msg: '未登录' };
  if (!key || !Number.isFinite(limit) || limit <= 0) {
    return { ok: false, msg: 'quota_config_invalid' };
  }
  // 业务日取北京时间（2026-09 起，原 UTC 日导致额度早上 8 点才翻篇）。见 _shared/day-key。
  const today = cnDayKey();
  const quotaKey = docId || `${openid}_${key}_${today}`;
  // ai_quota 有 UNIQUE 索引 (_openid, date)。若多个配额桶(ai/erase/quark…)同日都写 date=today，
  // 第二个起会撞唯一索引 → 事务/set 失败 → quota_busy。故按 key 给 date 命名空间：各桶各一条、不相撞，
  // 且仍保「每桶每日一条」的去重语义。（aiAnalyzeWrong 内置 chargeQuota 走自己的 date=today，互不影响）
  const dateKey = dateKeyOverride || `${key}_${today}`;
  const _ = db.command;
  // 错误码必须设 quota_exhausted，前端 err-msg.js 才能映射到友好文案。
  const overLimit = () => ({
    ok: false, code: 'quota_exhausted',
    msg: overLimitMsg || `今日额度已用完 (${limit})`
  });

  if (typeof db.runTransaction === 'function') {
    try {
      return await db.runTransaction(async (transaction) => {
        const ref = transaction.collection(collection).doc(quotaKey);
        const qDoc = await ref.get().catch(() => null);
        const used = (qDoc && qDoc.data && qDoc.data.count) || 0;
        if (used >= limit) return overLimit();
        if (qDoc && qDoc.data) {
          await ref.update({
            data: { count: _.inc(1), updatedAt: db.serverDate() }
          });
        } else {
          await ref.set({
            data: { _openid: openid, date: dateKey, key, count: 1, updatedAt: db.serverDate() }
          });
        }
        return { ok: true, limit, used: used + 1 };
      });
    } catch (txErr) {
      const logged = await EL.write(db, { openid, type: 'quota_tx_failed', error: txErr, extra: { key } });
      if (!logged) Log.error('[chargeDailyQuota] tx failed + error_log failed:', txErr);
      return { ok: false, code: 'quota_busy', msg: 'quota_busy' };
    }
  }

  // 无事务环境降级：条件 update + probe + set
  // 关键：updated===0 不能直接 set，doc.set 是整文档覆盖，会把已超额的 count 刷回 1。
  // 必须先 probe，区分 doc 已存在且超额 vs doc 不存在两种情形。
  //
  // 2026-09 重要修正：原先这里写的是 `db.collection(c).doc(quotaKey).where(cond).update(...)`。
  // 那个链式形态在本地 @cloudbase/database 的类型定义里**不存在**
  // （DocumentReference 只有 set/update/remove/get/field/watch，where 在 Query 上），
  // 一旦运行时也不支持，异常会被下面的 catch 吞成 quota_busy →
  // 每日配额上限静默失效。这里统一改为官方文档明确支持、且语义等价的
  // `collection.where({ _id, ...条件 }).update()`：条件不满足时 stats.updated === 0，
  // 与原来的用法完全同构。（quotaKey 由 openid/key/日期拼成，不含用户可控内容。）
  try {
    const r = await db.collection(collection)
      .where({ _id: quotaKey, count: _.lt(limit) })
      .update({ data: { count: _.inc(1), updatedAt: db.serverDate() } });
    if (r && r.stats && r.stats.updated > 0) {
      return { ok: true, limit, used: -1 };
    }
    const probe = await db.collection(collection).doc(quotaKey).get().catch(() => null);
    if (probe && probe.data) {
      const used = probe.data.count || 0;
      if (used >= limit) return overLimit();
      const r2 = await db.collection(collection)
        .where({ _id: quotaKey, count: _.lt(limit) })
        .update({ data: { count: _.inc(1), updatedAt: db.serverDate() } });
      if (r2 && r2.stats && r2.stats.updated > 0) {
        return { ok: true, limit, used: used + 1 };
      }
      return overLimit();
    }
    try {
      await db.collection(collection).doc(quotaKey).set({
        data: { _openid: openid, date: dateKey, key, count: 1, updatedAt: db.serverDate() }
      });
      return { ok: true, limit, used: 1 };
    } catch (setErr) {
      const r2 = await db.collection(collection)
        .where({ _id: quotaKey, count: _.lt(limit) })
        .update({ data: { count: _.inc(1), updatedAt: db.serverDate() } });
      if (r2 && r2.stats && r2.stats.updated > 0) {
        return { ok: true, limit, used: -1 };
      }
      return overLimit();
    }
  } catch (e) {
    const logged = await EL.write(db, { openid, type: 'quota_atomic_failed', error: e, extra: { key } });
    if (!logged) Log.error('[chargeDailyQuota] atomic failed + error_log failed:', e);
    return { ok: false, code: 'quota_busy', msg: 'quota_busy' };
  }
}

module.exports = { chargeDailyQuota };
