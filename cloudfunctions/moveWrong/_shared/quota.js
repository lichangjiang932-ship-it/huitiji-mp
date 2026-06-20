// quota.js: 配额原子化工具（云函数共享版本）
//
// 当前 aiAnalyzeWrong 内嵌的 chargeQuota 已经走原子化（事务 + 条件 update 双路径），
// 这里抽出来给将来 eraseHandwriting / composeAndSave 等也想限额的云函数复用。
//
// 用法：
//   const { chargeDailyQuota } = require('./_shared/quota');
//   const r = await chargeDailyQuota(db, { openid, key: 'ai', limit: isVip ? 200 : 20 });
//   if (!r.ok) return { ok: false, msg: r.msg };

async function chargeDailyQuota(db, { openid, key, limit, collection = 'ai_quota' }) {
  if (!openid) return { ok: false, msg: '未登录' };
  if (!key || !Number.isFinite(limit) || limit <= 0) {
    return { ok: false, msg: 'quota_config_invalid' };
  }
  const today = new Date().toISOString().slice(0, 10);
  const quotaKey = `${openid}_${key}_${today}`;
  // ai_quota 有 UNIQUE 索引 (_openid, date)。若多个配额桶(ai/erase/quark…)同日都写 date=today，
  // 第二个起会撞唯一索引 → 事务/set 失败 → quota_busy。故按 key 给 date 命名空间：各桶各一条、不相撞，
  // 且仍保「每桶每日一条」的去重语义。（aiAnalyzeWrong 内置 chargeQuota 走自己的 date=today，互不影响）
  const dateKey = `${key}_${today}`;
  const _ = db.command;
  // 错误码必须设 quota_exhausted，前端 err-msg.js 才能映射到友好文案。
  const overLimit = () => ({ ok: false, code: 'quota_exhausted', msg: `今日额度已用完 (${limit})` });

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
      try {
        await db.collection('error_log').add({ data: {
          _openid: openid,
          type: 'quota_tx_failed',
          key,
          msg: String(txErr && (txErr.errMsg || txErr.message) || txErr).slice(0, 200),
          at: db.serverDate()
        }});
      } catch (logErr) {
        console.error('[chargeDailyQuota] tx failed + error_log failed:', txErr, logErr);
      }
      return { ok: false, msg: 'quota_busy' };
    }
  }

  // 无事务环境降级：条件 update + probe + set
  // 关键：updated===0 不能直接 set，doc.set 是整文档覆盖，会把已超额的 count 刷回 1。
  // 必须先 probe，区分 doc 已存在且超额 vs doc 不存在两种情形。
  try {
    const r = await db.collection(collection).doc(quotaKey)
      .where({ count: _.lt(limit) })
      .update({ data: { count: _.inc(1), updatedAt: db.serverDate() } });
    if (r && r.stats && r.stats.updated > 0) {
      return { ok: true, limit, used: -1 };
    }
    const probe = await db.collection(collection).doc(quotaKey).get().catch(() => null);
    if (probe && probe.data) {
      const used = probe.data.count || 0;
      if (used >= limit) return overLimit();
      const r2 = await db.collection(collection).doc(quotaKey)
        .where({ count: _.lt(limit) })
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
      const r2 = await db.collection(collection).doc(quotaKey)
        .where({ count: _.lt(limit) })
        .update({ data: { count: _.inc(1), updatedAt: db.serverDate() } });
      if (r2 && r2.stats && r2.stats.updated > 0) {
        return { ok: true, limit, used: -1 };
      }
      return overLimit();
    }
  } catch (e) {
    try {
      await db.collection('error_log').add({ data: {
        _openid: openid,
        type: 'quota_atomic_failed',
        key,
        msg: String(e && (e.errMsg || e.message) || e).slice(0, 200),
        at: db.serverDate()
      }});
    } catch (logErr) {
      console.error('[chargeDailyQuota] atomic failed + error_log failed:', e, logErr);
    }
    return { ok: false, msg: 'quota_busy' };
  }
}

module.exports = { chargeDailyQuota };
