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
      } catch (_) {
        return { ok: true, alreadyRefunded: true };
      }
    }

    await db.collection('ai_quota').doc(quotaKey)
      .where({ count: _.gt(0) })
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
