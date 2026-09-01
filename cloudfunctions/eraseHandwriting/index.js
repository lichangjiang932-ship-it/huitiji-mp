// eraseHandwriting: 试卷擦除 (去手迹)
// 入参: { fileID }  出参: { ok, erasedFileID, tempURL/erasedURL, pending? }
//
// 四档 provider (按 ERASE_PROVIDER 环境变量):
//   - quark:  夸克扫描王 图像去手写 handwriting_remover (推荐, 返回干净整页图; 需 QUARK_API_KEY_ID/QUARK_API_KEY)
//   - jimp:   纯算法去红蓝墨水 (默认, 零成本, 适合圆珠笔批改)
//   - baidu:  百度智能云 image-process erasePaper (需 BAIDU_API_KEY/SECRET_KEY)
//   - openai: OpenAI vision + 文本掩膜 (需 OPENAI_API_KEY)
const cloud = require('wx-server-sdk');
cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV });
// codex-audit #2: db 必须在模块顶层（VIP 门禁在 main 入口就要用，原先函数内声明会 TDZ 崩溃）
const db = cloud.database();
const { isOwnedPathStrict } = require('./_shared/path-guard');
const { chargeDailyQuota } = require('./_shared/quota');
const { peekImageDimensions, MAX_DECODE_PIXEL } = require('./_shared/image-peek');

const PROVIDER = (process.env.ERASE_PROVIDER || 'jimp').toLowerCase();
// 每日擦除额度（保守默认 30，可经 ERASE_DAILY_LIMIT 覆盖）。擦除走全图解码是算力放大点，
// 仅靠 2s/2 次限速不足以挡住"慢速但持续"的刷量，叠一道每日额度兜底。
const ERASE_DAILY_LIMIT = Number(process.env.ERASE_DAILY_LIMIT) || 30;

exports.main = async (event) => {
  // P1-1: feature-flag 后端兜底（即使前端被绕过，后端也拒）
  if (process.env.ERASE_ENABLED !== '1') {
    return { ok: false, code: 'feature_disabled', msg: '功能暂未开放' };
  }
  const { fileID, wrongId } = event;
  const openid = cloud.getWXContext().OPENID;
  if (!openid) return { ok: false, code: 'unauthenticated', msg: '未登录' };
  // 2026-06-12 全功能 VIP 门禁（新用户 3 天试用）：_shared/vip-gate，VIP_GATE_DISABLED=1 急停
  const vipGate = await require('./_shared/vip-gate').requireVipOrTrial(db, openid);
  if (vipGate) return vipGate;
  if (!fileID) return { ok: false, code: 'missing_param', msg: '缺 fileID' };

  // P0-5: deleting 账号闸门
  const _agBlocked = await require('./_shared/account-guard').guardNotDeleting(db, openid);
  if (_agBlocked) return _agBlocked;
  // audit4-D: rate-limit、2s/2 次（擦除是重活上传+算法/外部 API）
  const RL = require('./_shared/rate-limit');
  if (!await RL.allow(db, 'eraseHandwriting:' + openid, 2000, 2, { failClosed: true })) {
    return { ok:false, code:'rate_limited', msg:'操作过于频繁' };
  }

  // 权限校验：fileID 必须是当前用户某条 wrong 的 imageFileID
  // （未入库前的 tmp/ 临时图也允许擦，但要求路径以 erase-temp/ 开头且 openid 子串匹配）
  const own = await db.collection('wrongs')
    .where({ _openid: openid, imageFileID: fileID })
    .limit(1)
    .get();
  if (!own.data || !own.data.length) {
    // P6 / C7: 允许未入库的临时擦除，但 fileID 路径必须有一段 === openid（严格段匹配）。
    // 避免被“拼 openid 到文件名”这类伪造路径绕过，以及子串匹配被 `/tmp/oABCdefgh/x.jpg`
    // 中任意拼字符接口骗过。
    if (!isOwnedPathStrict(fileID, openid)) {
      return { ok: false, code: 'permission_denied', msg: '无权限' };
    }
  }

  // 下载原图
  let imgBuf;
  try {
    const r = await cloud.downloadFile({ fileID });
    imgBuf = r.fileContent;
  } catch (e) {
    return { ok: false, code: 'download_failed', msg: '下载原图失败: ' + (e.errMsg || e.message) };
  }

  // 巨图守门：擦除必须全图解码（无降级路径），单边超过 MAX_DECODE_PIXEL 直接拒绝，
  // 防 8000×8000 PNG 解码 OOM。只 peek 文件头，不解码。peek 不出尺寸的（异常/未知格式）放行交给后续解码。
  const dim = peekImageDimensions(imgBuf);
  if (dim && (dim.w > MAX_DECODE_PIXEL || dim.h > MAX_DECODE_PIXEL)) {
    return { ok: false, code: 'image_too_large', msg: `图片尺寸过大（${dim.w}×${dim.h}），请压缩后重试` };
  }

  // 每日配额：在巨图守门之后、真正解码擦除之前扣额度——这样下载失败/巨图拒绝不白扣用户额度，
  // 而正常解码这条算力放大路径每次都计数。key='erase' → ai_quota 集合 docId openid_erase_YYYY-MM-DD，与 AI 桶隔离。
  const q = await chargeDailyQuota(db, { openid, key: 'erase', limit: ERASE_DAILY_LIMIT });
  if (!q.ok) {
    return { ok: false, code: q.code || 'quota_busy', msg: q.msg || '额度繁忙，请稍后重试' };
  }

  let outBuf;
  try {
    if (PROVIDER === 'quark')        outBuf = await eraseByQuark(imgBuf);
    else if (PROVIDER === 'baidu')   outBuf = await eraseByBaidu(imgBuf);
    else if (PROVIDER === 'openai')  outBuf = await eraseByOpenAI(imgBuf);
    else                             outBuf = await eraseByJimp(imgBuf);
  } catch (e) {
    return { ok: false, code: 'internal', msg: '擦除失败: ' + (e.message || e), provider: PROVIDER };
  }
  if (!outBuf) return { ok: false, code: 'internal', msg: '擦除返回空', provider: PROVIDER, pending: true };

  // 上传擦除后的图
  const cloudPath = `erased/${openid}/${Date.now()}_${Math.random().toString(36).slice(2,8)}.jpg`;
  let erasedFileID;
  try {
    const up = await cloud.uploadFile({ cloudPath, fileContent: outBuf });
    erasedFileID = up.fileID;
  } catch (e) {
    return { ok: false, code: 'upload_failed', msg: '上传擦除图失败: ' + e.message };
  }

  // 拿临时 URL 给前端直接显示
  let erasedURL = '';
  try {
    const t = await cloud.getTempFileURL({ fileList: [erasedFileID] });
    erasedURL = (t.fileList && t.fileList[0] && t.fileList[0].tempFileURL) || '';
  } catch (e) { /* 静默 */ }

  // 如果传了 wrongId，回写到 wrong 文档（同时校验归属）
  if (wrongId && own.data && own.data.length) {
    try {
      const w = await db.collection('wrongs').doc(wrongId).get();
      if (w.data && w.data._openid === openid) {
        await db.collection('wrongs').doc(wrongId).update({
          data: { erasedFileID, updatedAt: db.serverDate() }
        });
      }
    } catch (e) { /* 忽略回写失败 */ }
  }

  return { ok: true, erasedFileID, erasedURL, tempURL: erasedURL, provider: PROVIDER };
};

// ============= Provider 0: 夸克扫描王·图像去手写（推荐） =============
// serviceOption=scan, function_option=handwriting_remover → 返回去手写后的【干净整页图】(base64)，
// 含印刷题干 + 几何图，已抹掉学生手写/批改红字。与 quarkRecognize 同账号
// （QUARK_API_KEY_ID / QUARK_API_KEY）。签名/请求/解析在 quark-erase.js（可单测）。
async function eraseByQuark(buf) {
  const QE = require('./quark-erase.js');
  const r = await QE.removeHandwriting(buf.toString('base64'));
  if (!r || !r.ok) {
    const code = (r && r.code) || 'quark_error';
    throw new Error('夸克去手写失败: ' + code + (r && r.msg ? (' ' + r.msg) : ''));
  }
  let b64 = r.imageBase64 || '';
  const at = b64.indexOf('base64,');
  if (at >= 0) b64 = b64.slice(at + 7); // 去掉 data:image/...;base64, 前缀（若有）
  const out = Buffer.from(b64, 'base64');
  if (!out || !out.length) throw new Error('夸克去手写返回空图');
  return out;
}

// ============= Provider 1: jimp 纯算法 =============
// 思路: 红蓝墨水的 R/B 通道值远高于 G; 把这类像素拉成接近白色
// 批次3-P1-8: 擦除是纯 JS 全图像素遍历（无降级路径），大图在 256MB 云函数里解码/编码
// 峰值高。解码后先把工作图降到 ≤ERASE_WORK_MAX_SIDE(2048)：像素遍历 + JPEG 编码的
// bitmap 峰值从 64MB(4000²) 降到 16MB(2048²)。≤2048 的常见图（前端已压 1600 宽）零开销。
const ERASE_WORK_MAX_SIDE = 2048;
async function eraseByJimp(buf) {
  let Jimp;
  try { Jimp = require('jimp'); }
  catch (e) { throw new Error('jimp 未安装, 请在云函数 package.json 加 jimp 依赖并重新部署'); }

  const img = await Jimp.read(buf);
  const W = img.bitmap.width, H = img.bitmap.height;
  const longest = Math.max(W, H);
  if (longest > ERASE_WORK_MAX_SIDE) {
    const s = ERASE_WORK_MAX_SIDE / longest;
    img.resize(Math.max(1, Math.round(W * s)), Math.max(1, Math.round(H * s)));
  }
  const d = img.bitmap.data;
  for (let i = 0; i < d.length; i += 4) {
    const r = d[i], g = d[i+1], b = d[i+2];
    // 红墨水: R >> G,B 且 R 较高
    const isRed  = r > 130 && r - g > 30 && r - b > 30;
    // 蓝墨水: B >> R,G
    const isBlue = b > 110 && b - r > 30 && b - g > 20;
    if (isRed || isBlue) {
      // 拉成纸面白
      d[i] = d[i+1] = d[i+2] = 248;
    }
  }
  // 轻微对比度增强, 让印刷字更黑
  img.contrast(0.15);
  try {
    return await img.getBufferAsync(Jimp.MIME_JPEG);
  } finally {
    // 编码完成后主动释放 bitmap，让 GC 尽快回收大 buffer（云函数实例复用场景）。
    if (img.bitmap) img.bitmap.data = null;
  }
}

// ============= Provider 2: 百度智能云·文档去手写 =============
// 接口：ocr/v1/remove_handwriting（擦学生手写，保留印刷题干与几何图形）。
// 注意：不是 image-process/test_paper_correct——那个产品类目+方法名都不对，
//       会被百度回 "Unsupported openapi method"。本应用开通的是「文字识别·文档去手写」。
async function eraseByBaidu(buf) {
  const ak = process.env.BAIDU_API_KEY;
  const sk = process.env.BAIDU_SECRET_KEY;
  if (!ak || !sk) throw new Error('未配置 BAIDU_API_KEY / BAIDU_SECRET_KEY');

  const fetch = getFetch();
  // 1. 拿 access_token
  const tokRes = await fetch(
    `https://aip.baidubce.com/oauth/2.0/token?grant_type=client_credentials&client_id=${ak}&client_secret=${sk}`
  );
  const tok = await tokRes.json();
  if (!tok.access_token) throw new Error('百度 token 失败: ' + JSON.stringify(tok));

  // 2. 调「文档去手写」
  const body = 'image=' + encodeURIComponent(buf.toString('base64'));
  const r = await fetch(
    `https://aip.baidubce.com/rest/2.0/ocr/v1/remove_handwriting?access_token=${tok.access_token}`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body
    }
  );
  const j = await r.json();
  if (j.error_code) throw new Error('百度返回错误: ' + j.error_msg + ' (code ' + j.error_code + ')');
  // 结果图字段名各接口不一（image_processed / image_result / result / image），挨个兜底；
  // 都取不到时把响应键打出来，便于一次定位真实字段。
  const b64 = j.image_processed || j.image_result || j.result || j.image || '';
  if (!b64) throw new Error('百度返回空结果图，响应字段: ' + Object.keys(j).join(','));
  return Buffer.from(b64, 'base64');
}

// ============= Provider 3: OpenAI =============
// 备注: OpenAI 没有现成"擦试卷"接口, 这里走 image edit + 全图 mask
//   实际效果一般, 主要用于演示, 真生产建议用 baidu
async function eraseByOpenAI(buf) {
  const key = process.env.OPENAI_API_KEY;
  const base = process.env.OPENAI_BASE_URL || 'https://api.openai.com/v1';
  if (!key) throw new Error('未配置 OPENAI_API_KEY');

  const fetch = getFetch();
  const FormData = require('form-data');
  const form = new FormData();
  form.append('image', buf, { filename: 'in.png', contentType: 'image/png' });
  form.append('prompt', 'Remove all red and blue handwriting marks, keep the printed text and tables clean and white background.');
  form.append('size', '1024x1024');
  form.append('model', 'gpt-image-1');

  const r = await fetch(`${base}/images/edits`, {
    method: 'POST',
    headers: { Authorization: 'Bearer ' + key, ...form.getHeaders() },
    body: form
  });
  const j = await r.json();
  if (j.error) throw new Error('OpenAI: ' + (j.error.message || JSON.stringify(j.error)));
  const b64 = j.data && j.data[0] && j.data[0].b64_json;
  if (!b64) throw new Error('OpenAI 返回空');
  return Buffer.from(b64, 'base64');
}

function getFetch() {
  try { return require('node-fetch'); }
  catch (e) { throw new Error('node-fetch 未安装, 请在云函数 package.json 加 node-fetch ^2 依赖'); }
}
