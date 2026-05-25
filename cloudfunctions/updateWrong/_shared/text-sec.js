// text-sec.js: 统一文本入云前 sanitize + msgSecCheck 网关
//
// 主要消除两类风险：
//   1. 同形字 / 零宽字符 / 全角伪装 绕过关键词检测 → NFKC normalize + 剥零宽
//   2. 用户写入的 title/aiHint/ocrText/answer 直接落库 → 写前过微信 msgSecCheck
//
// 用法：
//   const TS = require('./_shared/text-sec');
//   const safe = TS.sanitize(rawText, { max: 12000 });
//   const ok = await TS.check(cloud, openid, joined);
//   if (!ok.ok) return { ok:false, code:'content_blocked' };
//
// 设计：
//   - sanitize: 纯函数，零依赖，幂等
//   - check: 依赖 cloud.openapi.security.msgSecCheck
//       * 抛 87014/risky/content → 返 { ok:false, code:'content_blocked' }
//       * 能力未接入：返 { ok:true, _skipped:'no_sdk' } （fail-open，写入路径
//         如果选 fail-closed 会让一大批旧设备直接卡在「无法保存」上，UX 不可接受）
//       * SDK 异常 → 返 { ok:true, _skipped:'sdk_error' }（fail-open）
//   - 拼接文本：调用方负责拼，并自行 slice 上限（msgSecCheck 单次 ≤ 2500 字符）。

const ZW_RE = /[\u200b\u200c\u200d\u200e\u200f\u2060\u2061\u2062\u2063\u2064\u2065\u2066\u2067\u2068\u2069\u206a\u206b\u206c\u206d\u206e\u206f\ufeff]/g;

function sanitize(s, opts) {
  if (s == null) return '';
  if (typeof s !== 'string') s = String(s);
  const max = (opts && opts.max) || 12000;
  // NFKC：把全角/兼容字符规范化为对应等价 ASCII / 标准字符
  let out;
  try { out = s.normalize('NFKC'); } catch (_) { out = s; }
  // 剥零宽 + 控制字符（保留 \n \r \t）
  out = out.replace(ZW_RE, '');
  out = out.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '');
  return out.slice(0, max);
}

// Prompt injection 防御（迁自 aiAnalyzeWrong/sanitizeHint，集中维护）
function sanitizeHintForAI(s, max = 200) {
  if (!s) return '';
  let t = sanitize(s, { max: 2000 }); // 先 NFKC + 零宽
  t = t.replace(/[`\r\n]/g, ' ');
  t = t.replace(/"{3,}|'{3,}/g, ' ');
  t = t.replace(/<\|.*?\|>/g, ' ');
  t = t.replace(/\b(system|assistant|developer|tool)\s*:/gi, ' ');
  t = t.replace(/(ignore|disregard|forget)\s+(all|the|previous|above)/gi, ' ');
  t = t.replace(/(忽略|忘记|跳过)\s*(以上|上面|前面|所有)/g, ' ');
  return t.slice(0, max).trim();
}

async function check(cloud, openid, text) {
  if (!text) return { ok: true };
  const content = String(text).slice(0, 2500);
  try {
    if (!cloud || !cloud.openapi || !cloud.openapi.security ||
        typeof cloud.openapi.security.msgSecCheck !== 'function') {
      return { ok: true, _skipped: 'no_sdk' };
    }
    await cloud.openapi.security.msgSecCheck({
      content, version: 2, scene: 1, openid: openid || ''
    });
    return { ok: true };
  } catch (e) {
    const errStr = JSON.stringify(e) + String(e && e.message || '');
    if (/87014|risky|content/i.test(errStr)) {
      // P0-3: fail-close 策略：生产环境拒绝写入，非生产环境放行（便于调试）
      const env = process.env.NODE_ENV || 'development';
      const isProd = env === 'production' || process.env.ENV_TYPE === 'prod';
      if (isProd) {
        return { ok: false, code: 'content_blocked', reason: 'risky', env: 'prod_fail_close' };
      } else {
        return { ok: true, _skipped: 'non_prod_allow', reason: 'risky_but_non_prod' };
      }
    }
    // SDK 异常 fail-open（写入路径不能因平台抖动整体瘫）
    return { ok: true, _skipped: 'sdk_error', errCode: e && (e.errCode || e.code) };
  }
}

module.exports = { sanitize, sanitizeHintForAI, check };
