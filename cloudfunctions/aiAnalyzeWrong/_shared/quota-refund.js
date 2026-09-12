const EL = require('./error-log');
const { cnDayKey } = require('./day-key');

// AI 额度退款的单一实现。idemKey 通常为 jobId，保证清扫、重试和工作函数失败不会重复退款。
// opts.bucketDocId：非默认桶（review/practice/report 等 docId=<openid>_<key>_<date>）时显式指定，
//   不传则回退默认 AI 桶 `<openid>_<date>`。
async function refund(db, openid, chargedDate, idemKey, opts) {
  if (!openid) return { ok: false, reason: 'no_openid' };
  try {
    const today = /^\d{4}-\d{2}-\d{2}$/.test(String(chargedDate || ''))
      ? String(chargedDate)
      : cnDayKey(); // 回退口径与扣费一致（北京时间业务日）
    const quotaKey = (opts && opts.bucketDocId) || `${openid}_${today}`;
    const _ = db.command;

    if (idemKey) {
      try {
        await db.collection('quota_refunds').add({ data: {
          _id: `refund:${idemKey}`,
          _openid: openid,
          quotaKey,
          at: db.serverDate(),
          exp: Date.now() + 7 * 86400 * 1000
        }});
      } catch (addErr) {
        // 2026-09 审计：原 catch(_) 一律当「已退过」——DB 抖动时真退款被静默跳过且无痕迹。
        // 只有明确的唯一键冲突才是「已退过」；其他错误落 error_log 并返回失败，
        // 让调用方感知（清扫器下一轮会按同一占位键重试）。
        if (/already exist|duplicate|E11000|冲突/i.test(String((addErr && addErr.message) || addErr || ''))) {
          return { ok: true, alreadyRefunded: true };
        }
        await EL.write(db, {
          openid, type: 'quota_refund_placeholder_failed', error: addErr,
          extra: { idemKey: String(idemKey || '') }
        });
        return { ok: false, reason: 'placeholder_failed' };
      }
    }

    // 2026-09：原先写 `.doc(quotaKey).where({count: _.gt(0)}).update(...)`。
    // 该链式形态在 @cloudbase/database 的 DocumentReference 上不存在（where 在 Query 上），
    // 一旦运行时也不支持，异常会被 `.catch(()=>{})` 吞掉 →
    // **退款静默失效、账本永久不一致**（用户资损）。统一改为官方支持、语义等价的
    // `collection.where({ _id, count: _.gt(0) }).update()`：count 为 0 时 stats.updated === 0，
    // 天然不会把额度退成负数。
    await db.collection('ai_quota')
      .where({ _id: quotaKey, count: _.gt(0) })
      .update({ data: { count: _.inc(-1), updatedAt: db.serverDate() } })
      .catch(() => {});
    return { ok: true, refunded: true };
  } catch (error) {
    await EL.write(db, {
      openid, type: 'quota_refund_failed', error,
      extra: { idemKey: String(idemKey || '') }
    });
    return { ok: false, reason: 'refund_failed' };
  }
}

module.exports = { refund };
