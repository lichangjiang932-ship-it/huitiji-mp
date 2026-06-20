// quark-erase.js · 夸克扫描王「图像去手写」(handwriting_remover) 纯逻辑（签名 / 请求构造 / 结果解析）
// 与 wx-server-sdk 解耦，便于单测（签名可对官方文档参考代码逐位校验）。
//
// 文档接口：POST https://scan-business.quark.cn/vision
//   serviceOption=scan, inputConfigs.function_option=handwriting_remover（图像去手写）
//   出参 ImageInfo[0].ImageBase64 —— 去手写后的【干净整页图】(含印刷题干+几何图，已抹掉手写笔迹)。
//
// 与 quarkRecognize/quark-vision.js 同一鉴权账号（business='vision'、SHA3-256），但本接口只返回整页图、
// 不返回结构化文字。组卷直接按用户框选 rect 裁这张干净图即得「这道题」，无需再单独裁几何图。

const crypto = require('crypto');

const BUSINESS = 'vision';            // 文档固定值，参与签名
const DEFAULT_URL = 'https://scan-business.quark.cn/vision';

// 签名算法名 → node crypto 摘要名（与 quark-vision.js 同款）
function digestAlgo(signMethod) {
  const m = String(signMethod || 'SHA3-256').toLowerCase();
  if (m === 'sha3-256' || m === 'sha3_256') return 'sha3-256';
  if (m === 'sha256') return 'sha256';
  if (m === 'sha1') return 'sha1';
  if (m === 'md5') return 'md5';
  throw new Error('Unsupported sign method: ' + signMethod);
}

// 签名：clientId_business_signMethod_signNonce_timestamp_clientSecret → 摘要 → 小写 hex
// 拼串里的 signMethod 用「原样大小写」(SHA3-256)，与文档 Python 参考代码一致。
function buildSignature({ clientId, clientSecret, signNonce, timestamp, signMethod = 'SHA3-256' }) {
  const raw = `${clientId}_${BUSINESS}_${signMethod}_${signNonce}_${timestamp}_${clientSecret}`;
  return crypto.createHash(digestAlgo(signMethod)).update(raw, 'utf8').digest('hex').toLowerCase();
}

function randomHex(n = 32) {
  return crypto.randomBytes(Math.ceil(n / 2)).toString('hex').slice(0, n);
}

// 构造 POST body。imgBase64 为「裸 base64」（无 data: 前缀，文档示例如此）。
// auto_crop / auto_rotate 关掉：保持输出与输入【同尺寸同朝向】——组卷是按「相对原图的 rect」裁这张
// 干净图的，若夸克自动裁切/旋转会让坐标对不上，裁出错位。
function buildRequestParam({
  imgBase64,
  clientId,
  clientSecret,
  signMethod = 'SHA3-256',
  signNonce = randomHex(32),
  timestamp = Date.now(),
  reqId = randomHex(32),
}) {
  const ts = String(timestamp);
  const signature = buildSignature({ clientId, clientSecret, signNonce, timestamp: ts, signMethod });
  return {
    dataBase64: imgBase64,
    dataType: 'image',
    serviceOption: 'scan',
    inputConfigs: JSON.stringify({
      function_option: 'handwriting_remover',
      auto_crop: 'false',
      auto_rotate: 'false',
    }),
    outputConfigs: JSON.stringify({ need_return_image: 'True' }),
    reqId,
    clientId,
    signMethod,
    signNonce,
    timestamp: ts,
    signature,
  };
}

// 解析去手写返回 → { ok, imageBase64, width, height, angle } 或 { ok:false, code, msg }
// ImageInfo 可能在顶层，也可能嵌在 data / result / Result 下（不同网关层级）。
function parseRemoved(body) {
  if (!body || typeof body !== 'object') return { ok: false, code: 'empty_body', msg: '空响应' };
  // 业务码：文档成功为 "00000"（部分网关也可能用数字 0）；成功响应可能不带 code（只有 ImageInfo）。
  if (body.code != null && String(body.code) !== '00000' && body.code !== 0) {
    return { ok: false, code: String(body.code), msg: body.message || body.msg || '' };
  }
  const root = (body && Array.isArray(body.ImageInfo)) ? body
    : (body && body.data && Array.isArray(body.data.ImageInfo)) ? body.data
    : (body && body.result && Array.isArray(body.result.ImageInfo)) ? body.result
    : (body && body.Result && Array.isArray(body.Result.ImageInfo)) ? body.Result
    : body;
  const arr = root && root.ImageInfo;
  const ii = Array.isArray(arr) ? arr[0] : arr;
  const b64 = (ii && typeof ii === 'object' && typeof ii.ImageBase64 === 'string') ? ii.ImageBase64 : '';
  if (!b64) return { ok: false, code: 'no_image', msg: '去手写未返回图片' };
  return {
    ok: true,
    imageBase64: b64,
    width: Number(ii.Width) || 0,
    height: Number(ii.Height) || 0,
    angle: Number(ii.Angle) || 0,
  };
}

// 实际网络调用（CF 内用）。fetch 默认 lazy-require node-fetch（v2，支持 timeout 选项），测试可注入。
async function removeHandwriting(imgBase64, opts = {}) {
  const {
    // 夸克控制台凭据：API Key ID → clientId（公开标识，进请求体）；API Key → clientSecret（密钥，仅参与签名）。
    // 与 quarkRecognize 同账号；兼容老变量名兜底。
    clientId = process.env.QUARK_API_KEY_ID || process.env.QUARK_CLIENT_ID,
    clientSecret = process.env.QUARK_API_KEY || process.env.QUARK_CLIENT_SECRET,
    baseUrl = process.env.QUARK_BASE_URL || DEFAULT_URL,
    timeoutMs = Number(process.env.QUARK_ERASE_TIMEOUT_MS) || 45000,
    fetchImpl,
  } = opts;
  if (!clientId || !clientSecret) {
    const e = new Error('未配置 QUARK_API_KEY_ID / QUARK_API_KEY');
    e.code = 'quark_not_configured';
    throw e;
  }
  const fetch = fetchImpl || require('node-fetch');
  const param = buildRequestParam({ imgBase64, clientId, clientSecret });
  const r = await fetch(baseUrl, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(param),
    timeout: timeoutMs, // node-fetch v2：超时自动 abort，避免挂死吃满云函数超时
  });
  const body = await r.json();
  return parseRemoved(body);
}

module.exports = {
  BUSINESS,
  DEFAULT_URL,
  buildSignature,
  buildRequestParam,
  parseRemoved,
  removeHandwriting,
  _digestAlgo: digestAlgo,
};
