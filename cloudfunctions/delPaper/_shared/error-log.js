// error-log.js: error_log 统一写入口（TTL + 脱敏）
//
// 两个问题促成本模块：
//   1. error_log 无限增长 —— 各处直接 .add() 且从不清理，集合只涨不落。
//      现在每条都带 exp（默认 30 天），cleanupExpiredExports 按 exp 清，
//      db-schema 也给 exp 建了索引供 TTL 使用。
//   2. msg 里裹着原始异常串 —— errMsg 常含 fileID(带 openid 路径段)、URL query、
//      手机号等。落库前统一过 redact()，避免运维日志变成一份 PII 副本。
//
// 用法：
//   const EL = require('./_shared/error-log');
//   await EL.write(db, { openid, type: 'quota_tx_failed', error: e, extra: { key } });

const Log = require('./log');

const DEFAULT_TTL_DAYS = 30;

// 脱敏规则：只留够定位问题的形状，不留可直接回指到人的值。
// 顺序有讲究——先替换长而具体的（fileID / URL），再替换裸 openid，避免把已替换的占位再切一刀。
function redact(input) {
  let s = String(input == null ? '' : input);
  // cloud:// fileID：抹掉中间目录（openid 就藏在这些段里），只留文件名。
  // 保留文件名是有意的——排障要靠它定位是哪个对象出的问题；
  // 文件名里若也拼了 openid，会被下面的裸 openid 规则再扫一遍。
  s = s.replace(/cloud:\/\/[^\s'"]+/g, (m) => {
    const base = m.split('/').filter(Boolean).pop() || '';
    return base ? `cloud://<redacted>/${base}` : 'cloud://<redacted>';
  });
  // URL 的 query string 常带 token / signature / openid
  s = s.replace(/([?&])([\w-]+)=([^&\s'"]+)/g, '$1$2=<redacted>');
  // 裸 openid：微信 openid 通常是 o + 27 位 [A-Za-z0-9_-]，
  // 但历史/测试数据长度有出入，放宽到 21-31 位，避免漏网。
  s = s.replace(/\bo[A-Za-z0-9_-]{21,31}\b/g, '<openid>');
  // 手机号 / 长数字串（订单号、身份证等）
  s = s.replace(/\b1[3-9]\d{9}\b/g, '<phone>');
  s = s.replace(/\b\d{15,20}\b/g, '<num>');
  return s;
}

// 从异常对象里提出一句可读的 message（不含 stack —— stack 里全是路径噪声且更容易夹带数据）。
function messageOf(error) {
  if (!error) return '';
  if (typeof error === 'string') return error;
  return String(error.errMsg || error.message || error.msg || error);
}

// 写一条 error_log。永远不抛：日志失败不能反过来打挂业务，降级到 Log.warn。
// _openid 保留原值（注销要按 _openid 清，且它本就是本表的查询键）；被脱敏的是自由文本 msg。
async function write(db, { openid, type, error, msg, extra, ttlDays } = {}) {
  if (!db || !type) return false;
  const days = Number.isFinite(ttlDays) && ttlDays > 0 ? ttlDays : DEFAULT_TTL_DAYS;
  try {
    const data = {
      _openid: openid || '',
      type: String(type),
      msg: redact(msg != null ? msg : messageOf(error)).slice(0, 200),
      at: db.serverDate(),
      // cleanupExpiredExports 按 exp 清；与 rate_limit / quota_refunds 同一套口径
      exp: Date.now() + days * 86400 * 1000
    };
    if (extra && typeof extra === 'object') {
      // extra 是调用方给的结构化字段（key/bookId/source 等），同样过一遍脱敏
      for (const k of Object.keys(extra)) {
        const v = extra[k];
        if (v == null) continue;
        data[k] = typeof v === 'string' ? redact(v).slice(0, 200) : v;
      }
    }
    await db.collection('error_log').add({ data });
    return true;
  } catch (e) {
    Log.warn('[error-log] write failed', type, e && e.message);
    return false;
  }
}

module.exports = { write, redact, DEFAULT_TTL_DAYS };
