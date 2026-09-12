// updateWrong: 改写一道错题（练习+1 / mastery / lastCorrect / 任意字段）
const cloud = require('wx-server-sdk');
cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV });
const db = cloud.database();
const _ = db.command;
const TS = require('./_shared/text-sec');
const C = require('./_shared/clamp');
const { isOwnedPathStrict } = require('./_shared/path-guard');
const { SUBJECTS } = require('./_shared/constants');

// 注意 (audit C2)：bookId / grade / gradeBase / term 这类“归属类”字段
// 不走 updateWrong，请调 moveWrong（跨本子）。detail 页的 AI 识别学科不会覆盖原 subject。
//
// 2026-09 修正：上面那句「detail 的 AI 识别学科不会覆盖原 subject」曾经是**静默失效**的
// ——前端 detail.js 一直在 patch 里带 subject，但本白名单不含它，导致「用户当场看到科目变了、
// 刷新后打回原样」。subject 因此单独开一个口子：只接受 SUBJECTS 白名单内的值（其余丢弃），
// bookId/grade/gradeBase/term 仍然禁走本函数（它们决定题目归属哪一本，必须经 moveWrong）。
const ALLOWED = [
  'practiced', 'mastery', 'lastCorrect', 'lastPracticeAt',
  'title', 'tags', 'aiHint', 'ocrText',
  'answer', 'knowledge', 'aiAnswer', 'aiExplain', 'aiSteps', 'aiPlan', 'aiQuestionCount',
  'aiModelAgreement', 'aiVisionAnswer', 'aiComparisonNote', 'aiNeedsReview',
  'questionType', 'questionTypeUserSet',
  // ★ AI 讲题回写识别出的学科（仅白名单值；归属类字段仍禁走本函数，见上方注释）
  'subject',
  // ★ 智能教练新增字段
  'knowledgePoints', 'errorType', 'difficulty',
  'lastReviewedAt', 'nextReviewAt', 'reviewIntervalIndex',
  // ★ 夸克题目识别裁出的几何图（cloud fileID）
  'figureFileID',
  // ★ AI 识别出的图形包围盒（归一化 nx/ny/nw/nh，原图坐标系，与 rect 同空间）——组卷裁原图贴图用
  'figureRect',
  // ★ figureRect 相对哪张图：'erased'(去手写图坐标) / 'original'(原图坐标)。组卷据此决定裁哪张图，避免坐标错位
  'figureSource',
  // ★ 夸克图像去手写后的「干净整页图」（cloud fileID）——组卷按 rect 裁这张图
  'erasedFileID',
  // ★ 原图 fileID：详情页「旋转」纠正横躺题图会重写它（转正后重新上传的新 fileID）
  'imageFileID',
  // ★ 用户拍的「真实答案」图（cloud fileID）——AI 答案仅辅助，拍答案作权威参考
  'answerImageFileID'
];

// 2026-06-12 商业模式：复习状态推进（「会了/还要练」的艾宾浩斯排期 + 掌握度）零 AI 成本、
// 是留存核心，且已对用户承诺「已保存的错题仍可随时复习」。故 patch/inc 仅含这些字段时
// 豁免 VIP 门禁——试用结束/未开会员也能继续复习已有错题。
// 反之含任一其它字段（错因/难度/标题/AI 回写等编辑类）则过门禁。
const REVIEW_ONLY_FIELDS = [
  'practiced', 'mastery', 'lastCorrect', 'lastPracticeAt',
  'lastReviewedAt', 'nextReviewAt', 'reviewIntervalIndex'
];
const FILE_ID_FIELDS = new Set(['figureFileID', 'erasedFileID', 'answerImageFileID', 'imageFileID']);

function cleanString(v, max = 1000) {
  if (v == null) return '';
  return String(v).slice(0, max);
}

function cleanStringArray(v, maxItems = 30, maxLen = 100) {
  if (!Array.isArray(v)) return [];
  return v
    .filter(x => x != null && typeof x !== 'object')
    .map(x => cleanString(x, maxLen))
    .filter(Boolean)
    .slice(0, maxItems);
}

function cleanField(k, v) {
  if (['practiced', 'mastery', 'lastPracticeAt'].includes(k)) {
    return C.clampField(k, v); // P1-6: 边界钳
  }
  if (k === 'lastCorrect') return !!v;
  if (k === 'tags' || k === 'knowledge' || k === 'knowledgePoints' || k === 'aiSteps' || k === 'aiPlan') {
    return cleanStringArray(v);
  }
  if (k === 'errorType') return cleanString(v, 30);
  if (k === 'difficulty') return C.clampField(k, v); // 1-5
  if (['lastReviewedAt', 'nextReviewAt'].includes(k)) return cleanString(v, 40);
  if (k === 'reviewIntervalIndex') return C.clampField(k, v); // 0-5
  // 学科只收白名单枚举：AI 可能返回「高等数学」「数学（人教）」这类越界值，
  // 一律丢弃（不写空串，避免把已有 subject 抹掉）。归一化口径与 addWrong 同源。
  if (k === 'subject') {
    const s = TS.sanitize(v, { max: 40 }).trim();
    return SUBJECTS.includes(s) ? s : undefined;
  }
  if (k === 'aiQuestionCount') return Math.max(0, Math.min(20, parseInt(v, 10) || 0)); // 图中题数（前端分题渲染用）
  if (k === 'aiModelAgreement') return ['match', 'mismatch', 'unsure'].includes(v) ? v : 'unsure';
  if (k === 'aiNeedsReview') return !!v;
  // grade / gradeBase / term / bookId 已从 ALLOWED 删除，不会走到这里（subject 已单列，见上）
  if (['title'].includes(k)) {
    return TS.sanitize(v, { max: 120 });
  }
  if (k === 'questionType') {
    return TS.sanitize(v, { max: 20 });
  }
  if (k === 'questionTypeUserSet') {
    return !!v;
  }
  if (['aiHint', 'ocrText', 'answer', 'aiAnswer', 'aiExplain', 'aiVisionAnswer', 'aiComparisonNote'].includes(k)) {
    return TS.sanitize(v, { max: 12000 });
  }
  if (k === 'figureFileID' || k === 'erasedFileID' || k === 'answerImageFileID' || k === 'imageFileID') {
    // cloud fileID 字符串（cloud://...），仅存引用，限长
    const s = cleanString(v, 300);
    return /^cloud:\/\//.test(s) ? s : '';
  }
  if (k === 'figureRect') {
    // 图形包围盒 {nx,ny,nw,nh}：四值均为 [0,1] 有限数且 nw/nh>0 才存，否则 null（清空）。
    // 与 aiAnalyzeWrong.cleanRectInput / generatePaper.isUsableRect 同口径，挡脏数据/越权。
    if (!v || typeof v !== 'object' || Array.isArray(v)) return null;
    const num = (x) => (Number.isFinite(Number(x)) ? Number(x) : NaN);
    const nx = num(v.nx), ny = num(v.ny), nw = num(v.nw), nh = num(v.nh);
    const inUnit = (n) => Number.isFinite(n) && n >= 0 && n <= 1;
    if (!inUnit(nx) || !inUnit(ny) || !inUnit(nw) || !inUnit(nh)) return null;
    if (!(nw > 0) || !(nh > 0)) return null;
    return { nx, ny, nw, nh };
  }
  return undefined;
}

exports.main = async (event) => {
  event = event || {};
  const patch = event.patch && typeof event.patch === 'object' && !Array.isArray(event.patch)
    ? event.patch
    : {};
  const inc = event.inc && typeof event.inc === 'object' && !Array.isArray(event.inc)
    ? event.inc
    : null;
  const id = cleanString(event && event.id, 80);
  if (!id) return { ok: false, code: 'missing_param', msg: '缺 id' };
  const openid = cloud.getWXContext().OPENID;
  if (!openid) return { ok: false, code: 'unauthenticated', msg: '未登录' };
  // 2026-06-12 全功能 VIP 门禁（新用户 3 天试用）：_shared/vip-gate，VIP_GATE_DISABLED=1 急停。
  // 复习状态推进（仅含 REVIEW_ONLY_FIELDS）豁免门禁——复习已有错题始终免费。
  const touchedKeys = [...Object.keys(patch), ...(inc ? Object.keys(inc) : [])];
  const reviewOnly = touchedKeys.length > 0 && touchedKeys.every(k => REVIEW_ONLY_FIELDS.includes(k));
  if (!reviewOnly) {
    const vipGate = await require('./_shared/vip-gate').requireVipOrTrial(db, openid);
    if (vipGate) return vipGate;
  }
  // P0-5: 抽 _shared/account-guard
  const _agBlocked = await require('./_shared/account-guard').guardNotDeleting(db, openid);
  if (_agBlocked) return _agBlocked;
  // audit4-D: rate-limit。1s/5 次（高频改 mastery/practiced 正常，但限制诡异狂点）
  const RL = require('./_shared/rate-limit');
  if (!await RL.allow(db, 'updateWrong:' + openid, 1000, 5)) {
    return { ok:false, code:'rate_limited', msg:'操作过于频繁' };
  }

  // 白名单字段
  const data = {};
  for (const k of Object.keys(patch)) {
    if (!ALLOWED.includes(k)) continue;
    const val = cleanField(k, patch[k]);
    // fileID 不是“知道字符串即可访问”的秘密。持久化前必须验证路径确属调用者，
    // 否则可先把他人 fileID 挂到自己的 wrong，再借 delWrong 的服务端权限删除他人文件。
    if (FILE_ID_FIELDS.has(k) && val && !isOwnedPathStrict(val, openid)) {
      return { ok: false, code: 'path_not_owned', msg: 'fileID 不属于当前用户' };
    }
    if (val !== undefined) data[k] = val;
  }
  if (inc && typeof inc === 'object') {
    for (const k of Object.keys(inc)) {
      // 增量只允许真正的数值计数字段，禁止对 fileID/文本/布尔字段构造 _.inc 脏数据。
      if (!['practiced', 'mastery'].includes(k)) continue;
      if (C.isIncBlocked(k)) continue; // P1-6: 禁止 inc 时间戳类字段
      // P1-6: 增量也限范围，不能单次 inc 出超过上限的量
      const delta = Number(inc[k]) || 0;
      const r = C.RANGES[k];
      const safeDelta = r ? Math.max(-r[1], Math.min(r[1], delta)) : delta;
      data[k] = _.inc(safeDelta);
    }
  }
  data.updatedAt = db.serverDate();

  // P1-4: 用户写入路径 msgSecCheck。knowledgePoints/tags 是用户可自由输入的文本
  // （知识点选择器支持自定义），同样要送审——上线审查发现旧版漏了这两个数组字段。
  // 2026-09: 删掉原先的 `.slice(0, 2500)`。字段上限是 12000（见 cleanField），预截断会让
  // 2500 字符之后的尾部**永久免审**；TS.check 内部本就按 2500 字符完整分块遍历全文
  // （见 _shared/text-sec.js「调用方不得预先截断」），这里不能替它截。
  const checkBlob = ['title','aiHint','ocrText','answer','aiAnswer','aiExplain','aiVisionAnswer','aiComparisonNote','knowledgePoints','tags']
    .map(k => {
      const v = data[k];
      if (typeof v === 'string') return v;
      if (Array.isArray(v)) return v.join('\n');
      return '';
    })
    .filter(Boolean).join('\n');
  // 2026-07: 写入路径改 fail-closed —— 漏审即拒，不放未审文本覆盖已有记录。
  if (checkBlob) {
    const sec = await TS.check(cloud, openid, checkBlob, { failClosed: true });
    if (!sec.ok) return { ok: false, code: sec.code || 'content_blocked', msg: '内容含有违规信息' };
  }

  // 原子校验归属：只更新当前 openid 自己的，避免 get 后再 update 的竞态
  const r = await db.collection('wrongs').where({ _id: id, _openid: openid }).update({ data });
  if (!r.stats || !r.stats.updated) return { ok: false, code: 'permission_denied', msg: '记录不存在或无权限' };
  return { ok: true, stats: r.stats };
};

// 仅供测试
exports._cleanField = cleanField;
exports._ALLOWED = ALLOWED;
exports._REVIEW_ONLY_FIELDS = REVIEW_ONLY_FIELDS;
