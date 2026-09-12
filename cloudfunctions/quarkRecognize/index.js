// quarkRecognize: 夸克扫描王·题目切分识别（结构化提取，原生区分印刷/手写）
// 入参: { fileID }   出参: { ok, questions:[{ ocrText, handwritten, illustrations[] }], count }
//
// 定位：这是「提取」步骤，不是「去手迹」。它把原图识别成结构化文字+插图坐标，
//   Type 原生区分 印刷/手写 → 只取印刷即得无手写干净题干（替代 ocrText 来源）。
//   下游：fillExtractTitles 用它的干净题干 + 裁出的插图 → 喂 MiMo 讲题 / 贴组卷。
//   去手迹仍各管各：要「绝对干净的几何图」时再叠 eraseHandwriting 擦图区。
const cloud = require('wx-server-sdk');
cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV });
const db = cloud.database();
const QV = require('./quark-vision');
const { isOwnedPathStrict } = require('./_shared/path-guard');
const { chargeDailyQuota } = require('./_shared/quota');
const QuotaRefund = require('./_shared/quota-refund');
const { cnDayKey } = require('./_shared/day-key');
const { peekImageDimensions } = require('./_shared/image-peek');
const Log = require('./_shared/log');

// 每日额度（夸克按量计费，叠一道兜底防刷）。夸克图片上限 10MB、长宽 < 8192px。
const QUARK_DAILY_LIMIT = Number(process.env.QUARK_DAILY_LIMIT) || 50;
const MAX_IMG_BYTES = 9 * 1024 * 1024;
const QUARK_MAX_PIXEL = 8192;

exports.main = async (event) => {
  // 总开关：未配置/未开通时后端直接拒（即使前端被绕过）
  if (process.env.QUARK_ENABLED !== '1') {
    return { ok: false, code: 'feature_disabled', msg: '功能暂未开放' };
  }
  const { fileID } = event || {};
  const openid = cloud.getWXContext().OPENID;
  if (!openid) return { ok: false, code: 'unauthenticated', msg: '未登录' };
  // 全功能 VIP 门禁（与 aiAnalyzeWrong/eraseHandwriting 一致）
  const vipGate = await require('./_shared/vip-gate').requireVipOrTrial(db, openid);
  if (vipGate) return vipGate;
  if (!fileID) return { ok: false, code: 'missing_param', msg: '缺 fileID' };

  // 注销中账号闸门
  const _agBlocked = await require('./_shared/account-guard').guardNotDeleting(db, openid);
  if (_agBlocked) return _agBlocked;

  // 限流：2s/2 次（外部 API，贵）
  const RL = require('./_shared/rate-limit');
  if (!await RL.allow(db, 'quarkRecognize:' + openid, 2000, 2)) {
    return { ok: false, code: 'rate_limited', msg: '操作过于频繁' };
  }

  // 归属：fileID 须是本人某条 wrong 的 imageFileID 或 erasedFileID（去手迹图也允许）
  const ownErr = await verifyOwnership(openid, fileID);
  if (ownErr) return ownErr;

  // 下载原图
  let imgBuf;
  try {
    const r = await cloud.downloadFile({ fileID });
    imgBuf = r.fileContent;
  } catch (e) {
    return { ok: false, code: 'download_failed', msg: '下载原图失败: ' + (e.errMsg || e.message) };
  }
  // 尺寸/体积守门（夸克上限，省得白扣额度白发请求）
  if (imgBuf && imgBuf.length > MAX_IMG_BYTES) {
    return { ok: false, code: 'image_too_large', msg: '图片超过夸克 10MB 上限，请压缩后重试' };
  }
  const dim = peekImageDimensions(imgBuf);
  if (dim && (dim.w > QUARK_MAX_PIXEL || dim.h > QUARK_MAX_PIXEL)) {
    return { ok: false, code: 'image_too_large', msg: `图片尺寸过大（${dim.w}×${dim.h}），请压缩后重试` };
  }

  // 每日额度：守门之后、真正调用之前扣，下载失败/巨图不白扣
  const q = await chargeDailyQuota(db, { openid, key: 'quark', limit: QUARK_DAILY_LIMIT });
  if (!q.ok) return { ok: false, code: q.code || 'quota_busy', msg: q.msg || '额度繁忙，请稍后重试' };
  // 以下失败路径必须退款（同桶同日，chargeDailyQuota 的 docId 形如 <openid>_quark_<业务日>）。
  // 该桶没有清扫器兜底，不退就是永久白扣。
  const quotaDate = cnDayKey();
  const refundQuark = () => QuotaRefund.refund(db, openid, quotaDate, '', { bucketDocId: `${openid}_quark_${quotaDate}` });

  // 调夸克（签名/请求/解析在 quark-vision.js）
  let result;
  try {
    result = await QV.recognizeQuestion(imgBuf.toString('base64'));
  } catch (e) {
    await refundQuark();
    return { ok: false, code: e.code || 'internal', msg: '夸克识别失败: ' + (e.message || e) };
  }
  if (!result.ok) {
    await refundQuark();
    // 夸克业务码（A0xxx/B0xxx/C0xxx）原样带回，便于排障
    return { ok: false, code: 'quark_error', quarkCode: result.code, msg: result.msg || ('夸克返回码 ' + result.code) };
  }

  // 调试（HOOKUP-1）：识别成功但没解出题目 → 把夸克原始响应打到云函数日志 + 带回截断样本。
  // 文档结果示例是名片，真实试卷返回的层级/字段名可能不同；看到真实结构后据此收敛 parseStructure。
  if (!result.questions.length) {
    let sample = '';
    try { sample = JSON.stringify(result.raw); } catch (_) { sample = String(result.raw); }
    const rawKeys = (result.raw && typeof result.raw === 'object') ? Object.keys(result.raw) : [];
    Log.info('[quarkRecognize] 空结果。夸克响应 keys=', JSON.stringify(rawKeys), ' body=', sample.slice(0, 3000));
    return { ok: true, questions: [], count: 0, debugRawKeys: rawKeys, debugRawSample: sample.slice(0, 2000) };
  }

  // ── 改动3：夸克在插图(Illustration)的 Value 里直接返回了【去手写后的干净几何图】(base64)，
  // 整张存为 figureFileID。无需裁矫正图、无需 jimp。fail-open：无图/上传失败 → figureFileID 空。
  let figureFileID = '';
  try {
    const ill = result.questions[0] && result.questions[0].illustrations && result.questions[0].illustrations[0];
    let b64 = (ill && typeof ill.image === 'string') ? ill.image : '';
    const at = b64.indexOf('base64,');
    if (at >= 0) b64 = b64.slice(at + 7);                 // 去掉 data:image/...;base64, 前缀（若有）
    if (b64) {
      const buf = Buffer.from(b64, 'base64');
      if (buf && buf.length) {
        const ext = b64.charAt(0) === 'i' ? 'png' : 'jpg'; // PNG base64 以 'iVBOR' 开头
        const cloudPath = `quark-figure/${openid}/${Date.now()}_${Math.random().toString(36).slice(2, 8)}.${ext}`;
        const up = await cloud.uploadFile({ cloudPath, fileContent: buf });
        figureFileID = up.fileID;
      }
    }
  } catch (e) {
    Log.warn('[quarkRecognize] 上传几何图失败(忽略):', e && (e.message || e));
  }
  return { ok: true, questions: result.questions, count: result.questions.length, figureFileID };
};

// 归属校验：与 aiAnalyzeWrong 同口径——imageFileID 或 erasedFileID 命中即可，
// 兜底允许 path 严格属于本人（erased/<openid>/... 或 wrong/<openid>/...）。
async function verifyOwnership(openid, fileID) {
  const _ = db.command;
  const own = await db.collection('wrongs')
    .where(_.or([
      { _openid: openid, imageFileID: fileID },
      { _openid: openid, erasedFileID: fileID }
    ]))
    .limit(1)
    .get();
  if (!own.data || !own.data.length) {
    if (!isOwnedPathStrict(fileID, openid)) {
      return { ok: false, code: 'permission_denied', msg: '无权限' };
    }
  }
  return null;
}

exports._verifyOwnership = verifyOwnership;
