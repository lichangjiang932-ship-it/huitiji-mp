// quark-vision.js · 夸克扫描王 视觉 API 纯逻辑（签名 / 请求构造 / 结果解析）
// 与 wx-server-sdk 解耦，便于单测（签名可对官方文档示例逐位校验）。
//
// 文档接口：POST https://scan-business.quark.cn/vision
//   serviceOption=structure, inputConfigs.function_option=RecognizeQuestion（题目切分）
//   出参 StructureInfo[].Detail[]，每条 { Type, Value, Confidence, InGraph }
//   Type ∈ PrintedText|WrittenText|PrintedFormula|WrittenFormula|Illustration|Stamp
//
// 关键价值：Type 原生区分「印刷 vs 手写」——只取 Printed* 即得无手写的干净题干/公式，
//           不再依赖去手迹。Illustration 即几何图/插图。

const crypto = require('crypto');

const BUSINESS = 'vision';            // 文档固定值，参与签名
const DEFAULT_URL = 'https://scan-business.quark.cn/vision';

// 签名算法名 → node crypto 摘要名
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
//
// ⚠️ HOOKUP-0（鉴权）：本实现严格照文档的 Python 参考代码（hashlib.sha3_256 = 标准 FIPS-202 SHA3-256，
//   node crypto 的 'sha3-256' 同款，已用空串标准向量验证）。
//   但文档「签名机制」那段的 prose 示例哈希(db17c4fd…)用标准 SHA3-256 复现不出来，且它和文档自己的
//   Python 代码也对不上——判定为文档示例过时/有误，故以「可运行的参考代码」为准。
//   若接真实账号后报签名错(A0205 签名方法错误 / A0100 未授权)，极可能夸克实际用 Keccak-256(常被误标 SHA3-256)：
//   届时 npm 装 'js-sha3' 之类，把 digestAlgo 换成 keccak256 即可，其它不动。
function buildSignature({ clientId, clientSecret, signNonce, timestamp, signMethod = 'SHA3-256' }) {
  const raw = `${clientId}_${BUSINESS}_${signMethod}_${signNonce}_${timestamp}_${clientSecret}`;
  return crypto.createHash(digestAlgo(signMethod)).update(raw, 'utf8').digest('hex').toLowerCase();
}

function randomHex(n = 32) {
  return crypto.randomBytes(Math.ceil(n / 2)).toString('hex').slice(0, n);
}

// 构造 POST body。imgBase64 为「裸 base64」（无 data: 前缀，文档示例如此）。
function buildRequestParam({
  imgBase64,
  clientId,
  clientSecret,
  functionOption = 'RecognizeQuestion',
  serviceOption = 'structure',
  needReturnImage = true,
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
    serviceOption,
    inputConfigs: JSON.stringify({ function_option: functionOption }),
    // need_return_image=True → 返回矫正图 + 文本/元素坐标（裁插图要用坐标）
    outputConfigs: JSON.stringify({ need_return_image: needReturnImage ? 'True' : 'False' }),
    reqId,
    clientId,
    signMethod,
    signNonce,
    timestamp: ts,
    signature,
  };
}

// 解析 StructureInfo → 按题分组的结构化结果。
// ⚠️ HOOKUP-1：StructureInfo 是否「按题目」分组、以及插图/文本的「坐标字段名」，文档示例（名片）
//    体现不出来。等你拿到一张真实试卷的返回 JSON，按真实字段微调 pickBBox / 分组逻辑即可。
function pickBBox(d) {
  // 坐标字段名待真实返回确认；先把常见命名都兜一遍，取到啥用啥。
  return d && (d.Coordinates || d.Coordinate || d.Rect || d.BBox || d.Box || d.Position || d.Points || null);
}

// 把一组 Detail 拆成 印刷题干 / 手写 / 插图 三类
function splitDetails(details) {
  const printed = [];
  const handwritten = [];
  const illustrations = [];
  for (const d of (details || [])) {
    const type = d && d.Type;
    const val = (d && typeof d.Value === 'string') ? d.Value : '';
    // InGraph 可能是布尔或字符串 "true"/"false"
    const inGraph = (d && (d.InGraph === true || d.InGraph === 'true'));
    if (type === 'PrintedText' || type === 'PrintedFormula') {
      // 图内标注(如几何图顶点 A/B/C/D)归图、不进题干——题干更干净，贴近夸克导出效果。
      if (!inGraph) printed.push(val);
    } else if (type === 'WrittenText' || type === 'WrittenFormula') {
      handwritten.push(val);
    } else if (type === 'Illustration') {
      // Illustration 的 Value 就是夸克返回的【去手写后的干净几何图】base64（不是文字）。
      illustrations.push({ bbox: pickBBox(d), inGraph: inGraph, image: val });
    }
    // Stamp 等其它类型忽略
  }
  return { printed, handwritten, illustrations };
}

// 返回：{ ok, questions:[{ ocrText(印刷题干，无手写), handwritten, illustrations:[{bbox}] }], raw }
function parseStructure(body) {
  if (!body || typeof body !== 'object') return { ok: false, code: 'empty_body', questions: [] };
  // 业务码：文档 "00000" 为成功
  if (body.code && String(body.code) !== '00000' && body.code !== 0) {
    return { ok: false, code: String(body.code), msg: body.message || body.msg || '', questions: [] };
  }
  // StructureInfo 可能在顶层，也可能嵌在 data / result / Result 下（文档示例 vs 真实返回）。
  // ⚠️ HOOKUP-1：拿到真实返回后按实际层级收敛这里。
  const root = (body && Array.isArray(body.StructureInfo)) ? body
    : (body && body.data && Array.isArray(body.data.StructureInfo)) ? body.data
    : (body && body.result && Array.isArray(body.result.StructureInfo)) ? body.result
    : (body && body.Result && Array.isArray(body.Result.StructureInfo)) ? body.Result
    : (body && body.data) ? body.data
    : body;
  const groups = Array.isArray(root.StructureInfo) ? root.StructureInfo : [];
  const questions = groups.map((g) => {
    const { printed, handwritten, illustrations } = splitDetails(g && g.Detail);
    return {
      ocrText: printed.join('\n').trim(),       // 干净题干+公式（喂 MiMo / 存 ocrText）
      handwritten: handwritten.join('\n').trim(), // 学生手写（如需对照可留，默认不入题干）
      illustrations,                              // 几何图/插图（带坐标 → 裁真图贴组卷）
    };
  });
  // 矫正图：need_return_image=True 时夸克在 ImageInfo[0].ImageBase64 返回整页矫正图，
  // 几何图 bbox 即相对这张图的像素坐标 → 裁它即得几何图（无需归一化）。
  const imgInfo = root && root.ImageInfo;
  const ii = Array.isArray(imgInfo) ? imgInfo[0] : imgInfo;
  const correctedImage = (ii && typeof ii === 'object' && ii.ImageBase64)
    ? { base64: ii.ImageBase64, width: Number(ii.Width) || 0, height: Number(ii.Height) || 0 }
    : null;
  return { ok: true, questions, correctedImage, raw: body };
}

// 插图 bbox（点集 [[x,y],…] 或 [x,y,w,h]）→ 外接矩形 {x,y,w,h}（像素，相对矫正图）。
function bboxToRect(bbox) {
  if (!Array.isArray(bbox) || !bbox.length) return null;
  if (typeof bbox[0] === 'number' && bbox.length === 4) {
    const w = bbox[2], h = bbox[3];
    return (w > 0 && h > 0) ? { x: Math.floor(bbox[0]), y: Math.floor(bbox[1]), w: Math.ceil(w), h: Math.ceil(h) } : null;
  }
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  bbox.forEach(function (p) {
    if (Array.isArray(p) && p.length >= 2) {
      const x = Number(p[0]), y = Number(p[1]);
      if (Number.isFinite(x) && Number.isFinite(y)) {
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
      }
    }
  });
  if (!(maxX > minX && maxY > minY)) return null;
  return { x: Math.floor(minX), y: Math.floor(minY), w: Math.ceil(maxX - minX), h: Math.ceil(maxY - minY) };
}

// 实际网络调用（CF 内用）。fetch 默认 lazy-require node-fetch，测试可注入。
async function recognizeQuestion(imgBase64, opts = {}) {
  const {
    // 夸克控制台凭据：API Key ID → clientId（公开标识，进请求体）；API Key → clientSecret（密钥，仅参与签名）。
    // 兼容老变量名做兜底。
    clientId = process.env.QUARK_API_KEY_ID || process.env.QUARK_CLIENT_ID,
    clientSecret = process.env.QUARK_API_KEY || process.env.QUARK_CLIENT_SECRET,
    baseUrl = process.env.QUARK_BASE_URL || DEFAULT_URL,
    functionOption = process.env.QUARK_FUNCTION_OPTION || 'RecognizeQuestion',
    fetchImpl,
  } = opts;
  if (!clientId || !clientSecret) {
    const e = new Error('未配置 QUARK_API_KEY_ID / QUARK_API_KEY');
    e.code = 'quark_not_configured';
    throw e;
  }
  const fetch = fetchImpl || require('node-fetch');
  const param = buildRequestParam({ imgBase64, clientId, clientSecret, functionOption });
  const r = await fetch(baseUrl, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(param),
    // node-fetch v2 的 timeout 选项（云函数 node 12 无全局 AbortController）。
    // 外部 API 不能裸等：挂死会拖到平台 30s 硬杀，期间用户额度已扣却没机会走退款路径。
    timeout: Number(process.env.QUARK_FETCH_TIMEOUT_MS) || 20000,
  });
  const body = await r.json();
  return parseStructure(body);
}

module.exports = {
  BUSINESS,
  DEFAULT_URL,
  buildSignature,
  buildRequestParam,
  splitDetails,
  parseStructure,
  bboxToRect,
  recognizeQuestion,
  _digestAlgo: digestAlgo,
};
