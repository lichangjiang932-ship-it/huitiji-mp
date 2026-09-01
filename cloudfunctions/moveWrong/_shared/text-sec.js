// text-sec.js: 统一文本入云前 sanitize + msgSecCheck 网关
//
// 主要消除两类风险：
//   1. 同形字 / 零宽字符 / 全角伪装 绕过关键词检测 → NFKC normalize + 剥零宽
//   2. 用户写入的 title/aiHint/ocrText/answer 直接落库 → 写前过微信 msgSecCheck
//
// 用法：
//   const TS = require('./_shared/text-sec');
//   const safe = TS.sanitize(rawText, { max: 12000 });
//   const ok = await TS.check(cloud, openid, joined, { failClosed: true });
//   if (!ok.ok) return { ok:false, code:'content_blocked' };
//
// 设计：
//   - sanitize: 纯函数，零依赖，幂等
//   - check: 依赖 cloud.openapi.security.msgSecCheck
//       * 抛 87014/risky/content → 返 { ok:false, code:'content_blocked' }
//       * 写入路径（addWrong/updateWrong/composeAndSave）与 AI 输出均传 failClosed:true：
//         漏审即拒。宁可拒一次写入，也不放未审文本落库（2026-07 审查决策，原写入侧 fail-open 已废）
//       * 长文本由本模块按 2500 字符完整分块，调用方不得预先截断
//
// 两个 escape hatch（默认都关闭）：
//   TEXT_SEC_ALLOW_RISKY=1  命中风险词仍放行。**仅非生产**：除变量外还要求 NODE_ENV 明确是
//                           development/test，线上（NODE_ENV 未设或 production）恒失效，误设也放不开。
//   TEXT_SEC_ALLOW_NO_SDK=1 小程序尚未开通 security.msgSecCheck 时，让 failClosed 调用退回放行。
//                           这是「部署期能力缺失」而非内容风险的过渡开关，开通后必须撤掉；
//                           它只影响 sec_not_enabled，SDK 抖动(sdk_error)与风险词照拒。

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

// 风险词放行后门。生产必须恒 false：云函数线上不会把 NODE_ENV 设成 development/test，
// 所以即使有人误配了 TEXT_SEC_ALLOW_RISKY=1，线上依然拒绝风险内容。
function allowRiskyBypass() {
  const optedIn = process.env.TEXT_SEC_ALLOW_RISKY === '1';
  if (!optedIn) return false;
  const env = String(process.env.NODE_ENV || '').toLowerCase();
  return env === 'development' || env === 'test';
}

async function check(cloud, openid, text, opts) {
  if (!text) return { ok: true };
  const failClosed = !!(opts && opts.failClosed);
  const fullText = String(text);
  const security = cloud && cloud.openapi && cloud.openapi.security;
  if (!security || typeof security.msgSecCheck !== 'function') {
    if (!failClosed) return { ok: true, _skipped: 'no_sdk' };
    // 平台能力没开通是部署问题，不是内容风险。生产开通前可用 TEXT_SEC_ALLOW_NO_SDK=1
    // 临时放行，避免整条写入链路被一个未开通的接口打死；开通后立即撤掉该变量。
    if (process.env.TEXT_SEC_ALLOW_NO_SDK === '1') {
      return { ok: true, _skipped: 'no_sdk_allowed' };
    }
    return { ok: false, code: 'content_blocked', reason: 'sec_not_enabled' };
  }

  let checkedChunks = 0;
  for (let offset = 0; offset < fullText.length; offset += 2500) {
    const content = fullText.slice(offset, offset + 2500);
    try {
      await security.msgSecCheck({
        content, version: 2, scene: 1, openid: openid || ''
      });
      checkedChunks++;
    } catch (e) {
      const errStr = JSON.stringify(e) + String(e && e.message || '');
      if (/87014|risky|content/i.test(errStr)) {
        // 内容命中风险词一律 fail-close；后门仅在非生产环境生效（见 allowRiskyBypass）。
        if (allowRiskyBypass()) {
          continue;
        }
        return { ok: false, code: 'content_blocked', reason: 'risky', checkedChunks };
      }
      if (failClosed) {
        return {
          ok: false,
          code: 'content_blocked',
          reason: 'sdk_error',
          errCode: e && (e.errCode || e.code),
          checkedChunks
        };
      }
      return { ok: true, _skipped: 'sdk_error', errCode: e && (e.errCode || e.code), checkedChunks };
    }
  }
  return { ok: true, checkedChunks };
}

module.exports = { sanitize, sanitizeHintForAI, check, _allowRiskyBypass: allowRiskyBypass };
