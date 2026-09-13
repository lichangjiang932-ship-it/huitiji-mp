// generatePaper v2.1: PDF 渲染 (pdfkit) + 题型分大题分组 + AI 文本优先
// 调用: { paperId } → { ok, fileID, count, authDownload: true }
const cloud = require('wx-server-sdk');
cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV });
const db = cloud.database();
const _ = db.command;
const PDFDocument = require('pdfkit');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const RL = require('./_shared/rate-limit');
const { guardNotDeleting } = require('./_shared/account-guard');
const { chargeDailyQuota } = require('./_shared/quota');
const QuotaRefund = require('./_shared/quota-refund');
const { cnDayKey } = require('./_shared/day-key');
// 巨图守门：解码前先 peek 文件头，单边超过 MAX_DECODE_PIXEL 跳过裁剪 → 贴整图，防 jimp 解码 OOM
const { peekImageDimensions, MAX_DECODE_PIXEL } = require('./_shared/image-peek');
const Log = require('./_shared/log');
const { QUESTION_TYPES } = require('./_shared/constants');
const { stripStudentWork, scanQuestionMarkers, sliceByMarkers, splitInlineNumbered } = require('./_shared/question-split');

// === 题型分组（与远程 HTML 版 contract 一致, 供 tests 取 _groupByType/_TYPE_ORDER）===
const TYPE_ORDER = QUESTION_TYPES;
const TYPE_LABELS = { '单选':'单选题','多选':'多选题','判断':'判断题','填空':'填空题','计算':'计算题','应用':'应用题','解答':'解答题','阅读':'阅读题','作文':'作文题','其他':'其他题' };
const CN_NUMS = ['一','二','三','四','五','六','七','八','九','十'];

// 按 TYPE_ORDER 分组, 组内保持 wrongs 原顺序
// 返回 [{type, label, items:[{w, idx, origIdx}]}] —— idx 是全卷连续编号
function groupByType(wrongs) {
  const buckets = new Map();
  TYPE_ORDER.forEach(t => buckets.set(t, []));
  wrongs.forEach((w, i) => {
    const t = (w && w.questionType && TYPE_ORDER.includes(w.questionType)) ? w.questionType : '其他';
    buckets.get(t).push({ w, origIdx: i });
  });
  let n = 0;
  const groups = [];
  TYPE_ORDER.forEach(t => {
    const arr = buckets.get(t);
    if (!arr.length) return;
    groups.push({
      type: t,
      label: TYPE_LABELS[t] || t,
      items: arr.map(({ w, origIdx }) => ({ w, idx: ++n, origIdx }))
    });
  });
  return groups;
}
exports._groupByType = groupByType;
exports._TYPE_ORDER = TYPE_ORDER;

// 中文字体 (用户需放在 fonts/ 下, 见 fonts/README.md)
const FONT_PATH = path.join(__dirname, 'fonts/NotoSansSC-Regular.ttf');
const FONT_BOLD_PATH = path.join(__dirname, 'fonts/NotoSansSC-Bold.ttf');
const HAS_FONT = fs.existsSync(FONT_PATH);
const HAS_BOLD = fs.existsSync(FONT_BOLD_PATH);

// stripStudentWork 等拆题核心函数已抽取到 ./_shared/question-split（单一真源）
exports._stripStudentWork = stripStudentWork; // 保留导出供测试

// 题干里 AI 标注的「【图：…】」是把图形转成的文字描述。组卷已经贴了真图时这段就多余，
// 还会让人误以为「图没出来、只剩一段文字」。故仅在确实贴图时，把它从题干里去掉，只留纯题干文字。
function stripFigureNotes(text) {
  return String(text || '')
    .replace(/【图[：:][^】]*】/g, '')  // 半/全角冒号都吃
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}
exports._stripFigureNotes = stripFigureNotes;

// 「图为主」排版时题号后跟的简短标签：用 title；太长（像把整段 OCR 当标题）就不显示，免得又变文字墙。
function shortLabel(w) {
  const s = w && w.title ? String(w.title).trim() : '';
  return (!s || s.length > 30) ? '' : s;
}
exports._shortLabel = shortLabel;

function getQuestionText(w) {
  if (w.ocrText && String(w.ocrText).trim()) return stripStudentWork(w.ocrText);
  if (w.title && String(w.title).trim()) return String(w.title).trim();
  // 走到这说明这题既没贴成图、也没题干文字。引导用户去补：去手写出题图 或 AI 讲题出题干。
  return '（此题暂无题图与题干：到详情页点「去手写」生成干净题图，或点「AI 讲题」提取题干）';
}

function getAnswerText(w) {
  return w.aiAnswer || w.answer || '';
}

// 单道错题的 aiAnswer/aiExplain 可能本身是多小题（一张图多题），
// 如 "1. 甲 2. 乙 3. 丙"。在 PDF 里挤成一行不好看，这里把子题拆换行。
// 保守：只有识别到 ≥2 个从 1 递增的子题号才拆；否则原样返回（防 3.14 误判）。
function formatMultiAnswer(text) {
  const s = String(text || '').trim();
  if (!s) return s;
  // 找行首/句末/空白/冒号逗号右括号后的 N[.．、]（点后不跟数字，排除小数）
  const re = /(?:^|[\n\r。！？!?；;：:，,）)]\s*|\s)(\d{1,3})\s*[.．、](?!\d)/g;
  const hits = [];
  let m;
  while ((m = re.exec(s)) !== null) {
    hits.push({ idx: m.index + m[0].indexOf(m[1]), no: parseInt(m[1], 10) });
  }
  // 只保留从 1 连续递增的链
  const chain = [];
  for (const h of hits) {
    if (chain.length === 0) { if (h.no === 1) chain.push(h); }
    else if (h.no === chain[chain.length - 1].no + 1) chain.push(h);
  }
  if (chain.length < 2) return s;
  // 在每个子题号起点前插换行（首题不动）
  let out = '';
  let cursor = 0;
  chain.forEach((h, i) => {
    out += s.slice(cursor, h.idx);
    if (i > 0) out += '\n';
    cursor = h.idx;
  });
  out += s.slice(cursor);
  return out.replace(/\n{2,}/g, '\n').trim();
}
exports._formatMultiAnswer = formatMultiAnswer;

// 按题型给作答留白 (pt, 1pt ≈ 1/72 inch)
// 真实试卷不画分隔线, 留对应大小空白让学生写
function answerSpacePt(w) {
  const t = w && w.questionType;
  switch (t) {
    case '单选': case '多选': case '判断': return 14;   // 一行内写字母
    case '填空':                         return 36;   // 2 行短答
    case '阅读':                         return 70;   // 5 行
    case '计算': case '应用': case '解答': return 90;   // 7 行竖式 / 推演
    case '作文':                         return 220;  // 接近一页
    default:                             return 50;   // 4 行
  }
}

// 直接 require, 不允许静默降级 (path-guard 漏部署 → 部署阶段就该崩)
//
// 2026-09 安全修正：**必须用 isOwnedPathStrict，不能用 isOwnedPath**。
// 本函数会拿这些 fileID 在服务端 `cloud.downloadFile` 并把图嵌进 PDF，
// 而弱版只要求「路径里有一段 === openid」，于是：
//   · 允许 `..`、空段（不拒路径跳转写法）
//   · 允许 openid 出现在任意层级（不要求父目录在业务白名单里）
// 严格版额外要求：真实 cloud:// 前缀、无空段/`.`/`..`、openid 段的父目录 ∈ ALLOWED_PARENT_DIRS
// （wrong/erase/answer/quark-figure/… 都在白名单内，本函数的三个字段都能通过）。
// 两个版本就在同一个 _shared/path-guard.js 里，改这一行即可。
const { isOwnedPathStrict } = require('./_shared/path-guard');

function pickOwnedImageFileID(w, openid) {
  // 夸克裁出的几何图优先（已是裁好的题图，组卷直接贴）；其次去手迹图、原图。
  const figure = w && w.figureFileID;
  if (figure && isOwnedPathStrict(figure, openid)) return figure;
  const erased = w && w.erasedFileID;
  if (erased && isOwnedPathStrict(erased, openid)) return erased;
  const original = w && w.imageFileID;
  if (original && isOwnedPathStrict(original, openid)) return original;
  return '';
}

exports._pickOwnedImageFileID = pickOwnedImageFileID;

// 「图形源」：组卷新口径——文字题干为正文，只把【图形】裁出来贴在文字下方。决定图形从哪取、要不要裁：
//   1. figureFileID（夸克已切好的几何图，整张即图形）→ { fileID, crop:null }，贴图前只裁白边；
//   2. figureSource==='erased' + erasedFileID + 可用 figureRect → 裁【去手写图】。
//      这是推荐路径：AI 讲题看的就是去手写图、figureRect 是相对它的坐标，裁同一张图坐标自洽，
//      且贴出来是无手写的干净几何图（详情页「先去手写、再 AI 讲题」产出）。
//   3. 否则 imageFileID（原图）+ 可用 figureRect → 裁【原图】（figureSource 缺省/为 'original' 的老数据，不回归）；
//   4. 取不到 → null（这道题没有可贴的图形，组卷只印文字题干）。
// 关键：figureRect 是「相对 AI 所看那张图」的归一化坐标，故【AI 看哪张、就裁哪张】。
// figureSource 字段标明相对哪张图，避免把 erased 坐标误裁到原图（尺寸/朝向不同 → 错位）。
function pickFigureSource(w, openid) {
  const figure = w && w.figureFileID;
  if (figure && isOwnedPathStrict(figure, openid)) return { fileID: figure, crop: null };
  // 去手写图坐标：AI 看的是去手写图，裁去手写图坐标自洽、图形干净。
  const erased = w && w.erasedFileID;
  if (w && w.figureSource === 'erased' && erased && isOwnedPathStrict(erased, openid) && isUsableRect(w.figureRect)) {
    return { fileID: erased, crop: w.figureRect };
  }
  // 原图坐标（老数据 / 没去手写就直接讲题）：figureSource 非 'erased' 时按原图裁。
  const original = w && w.imageFileID;
  if (original && isOwnedPathStrict(original, openid) && w && w.figureSource !== 'erased' && isUsableRect(w.figureRect)) {
    return { fileID: original, crop: w.figureRect };
  }
  return null;
}
exports._pickFigureSource = pickFigureSource;

// ===== 贴图「去笔记、像真题」：按用户框选 rect 裁剪 + 纯文字题分流 =====

// rect 合法性：必须是对象，nx/ny/nw/nh 均为有限数、nw/nh>0、且四个分量都在 [0,1] 内。
// addWrong 的 cleanRect 已把存库 rect 夹到该区间，这里再校验一次防老数据 / 脏数据。
// 任一不满足 → 返回 false → 调用方回退贴整图（绝不抛错）。
function isUsableRect(rect) {
  if (!rect || typeof rect !== 'object' || Array.isArray(rect)) return false;
  const { nx, ny, nw, nh } = rect;
  if (!Number.isFinite(nx) || !Number.isFinite(ny) || !Number.isFinite(nw) || !Number.isFinite(nh)) return false;
  if (!(nw > 0) || !(nh > 0)) return false;
  // 起点必须在图内 [0,1]，宽高不得 > 1（越界太离谱视为脏数据）。nx+nw 轻微越界由 clamp 收拢，这里不拦。
  if (nx < 0 || nx > 1 || ny < 0 || ny > 1 || nw > 1 || nh > 1) return false;
  return true;
}
exports._isUsableRect = isUsableRect;

// 纯函数（不依赖 jimp，可单测）：归一化 rect（0~1）→ 像素裁剪框。
// 四周外扩 pad（默认 3%）留边距防贴边切字；clamp 到图内，保证 w/h≥1 且 x+w≤W、y+h≤H 不越界。
function cropRectToPixels(W, H, rect, pad = 0.03) {
  const left = Math.max(0, Math.min(1, rect.nx - pad));
  const top = Math.max(0, Math.min(1, rect.ny - pad));
  const right = Math.max(0, Math.min(1, rect.nx + rect.nw + pad));
  const bottom = Math.max(0, Math.min(1, rect.ny + rect.nh + pad));
  const x = Math.max(0, Math.min(W - 1, Math.floor(left * W)));
  const y = Math.max(0, Math.min(H - 1, Math.floor(top * H)));
  const w = Math.max(1, Math.min(W - x, Math.ceil((right - left) * W)));
  const h = Math.max(1, Math.min(H - y, Math.ceil((bottom - top) * H)));
  return { x, y, w, h };
}
exports._cropRectToPixels = cropRectToPixels;

// 用 jimp 把整图 buffer 按 rect 裁成「这道题」区域。
// 【最重要的兜底】全程 fail-open：rect 非法 / jimp 缺失 / 巨图 / 读图或 crop 抛异常，
// 一律回退原始整图 buffer（cropped:false），绝不抛错中断整卷生成。
async function cropBufferByRect(buf, rect) {
  if (!Buffer.isBuffer(buf) || !buf.length) return { buffer: buf, cropped: false };
  if (!isUsableRect(rect)) return { buffer: buf, cropped: false };
  // jimp 是 optionalDependencies（与 pdfkit 同装太重，曾致云端安装中止、连 pdfkit 都没装上→函数加载即崩）。
  // 装上了就裁剪；没装上 require 抛错被这里接住 → 贴整图，绝不影响出卷。
  let Jimp;
  try { Jimp = require('jimp'); }
  catch (e) {
    Log.warn('[generatePaper] jimp 未安装（optional），贴整图:', e && e.message);
    return { buffer: buf, cropped: false };
  }
  // 巨图守门：只读文件头，不解码全图。单边 > MAX_DECODE_PIXEL 跳过裁剪贴整图，防 jimp 解码 OOM。
  const dim = peekImageDimensions(buf);
  if (dim && (dim.w > MAX_DECODE_PIXEL || dim.h > MAX_DECODE_PIXEL)) {
    Log.warn('[generatePaper] 图片过大跳过裁剪 (', dim.w, 'x', dim.h, ')');
    return { buffer: buf, cropped: false };
  }
  let img;
  try { img = await Jimp.read(buf); }
  catch (e) {
    Log.warn('[generatePaper] Jimp.read 失败，贴整图:', e && e.message);
    return { buffer: buf, cropped: false };
  }
  try {
    const W = img.bitmap && img.bitmap.width;
    const H = img.bitmap && img.bitmap.height;
    if (!(W > 1 && H > 1)) return { buffer: buf, cropped: false };
    const { x, y, w, h } = cropRectToPixels(W, H, rect);
    // 裁剪框几乎是整图 → 没必要裁，省一次重编码
    if (w >= W - 1 && h >= H - 1) return { buffer: buf, cropped: false };
    const out = await img.clone().crop(x, y, w, h).getBufferAsync(Jimp.MIME_JPEG);
    return { buffer: out, cropped: true };
  } catch (e) {
    Log.warn('[generatePaper] crop 失败，贴整图:', e && e.message);
    return { buffer: buf, cropped: false };
  }
}
exports._cropBufferByRect = cropBufferByRect;

// 题型「常强依赖图形」集合：计算/应用/解答 常带几何图/函数图象/统计图，一律保图（即便没识别到线索词）。
const GRAPHIC_DEPENDENT_TYPES = new Set(['计算', '应用', '解答']);
// 题干引用图的线索词：出现任一即说明这题离不开图，绝不能当纯文字丢图。
const FIGURE_REF_RE = /如图|图中|图示|看图|见图|右图|左图|下图|上图|图所示|坐标系|数轴|示意图|阴影|几何|三角形|四边形|平行四边形|梯形|扇形|图象|图像|统计图|条形图|柱状图|折线图|网格图|方格图/;

// 判断一道题是否「纯文字题」——可只排印刷体题干、不贴图。
// 【偏保守】仅当：ocrText 去空白后实质够长（≥10 字）、题型不在强依赖图形集合、且题干无引用图线索时，才判纯文字。
// 任何拿不准一律返回 false（保留图，走裁剪贴图），宁可多贴一张也绝不把有图形的题误判成纯文字而丢图。
// 注：调用方只在「该题确有可用题图且 withImage 开启」时才用本判定，故这里只需聚焦文字/题型启发式。
function isTextOnlyQuestion(w) {
  if (!w) return false;
  const txt = w.ocrText ? String(w.ocrText).trim() : '';
  if (txt.length < 10) return false;                              // 题干太短/缺失 → 不敢判纯文字，保图
  if (GRAPHIC_DEPENDENT_TYPES.has(w.questionType)) return false;  // 计算/应用/解答 → 保图
  if (FIGURE_REF_RE.test(txt)) return false;                      // 题干自述「如图/坐标系/…」→ 保图
  return true;
}
exports._isTextOnlyQuestion = isTextOnlyQuestion;

// ===== 一张多题照片：组卷渲染时按题号拆成多道「子题」 =====
//
// 背景：一张照片存成一条 wrongs 记录，多道题的题干全拼进同一个 ocrText
//（用印刷编号「【337】…【338】…」或「1. …2. …」分隔），aiAnswer/aiExplain 同理。
// 若整条当「第 1 题」渲染，PDF 里多题挤成一坨、无间距、无逐题作答区，贴图也贴错位置。
// 这里在渲染层把一条记录拆成子题数组，让每道题各自编号、留作答区、图形贴到对应题下。
// 【偏保守】拿不准一律返回单元素数组（等价现状、零回归）。

// scanQuestionMarkers / sliceByMarkers / splitInlineNumbered 已抽取到 ./_shared/question-split

// 一条记录拆成多道子题。返回 [{ qText, answer, explain }]（长度 ≥1）。
// 拆分闸门（保守，防把一道题的 (1)(2) 小问拆散）：
//   · aiQuestionCount === 1 → 强制单题；
//   · aiQuestionCount > 1  → 拆；
//   · aiQuestionCount 缺失 → 仅当 ocrText 含 ≥2 个【N】方括号标记才拆（裸数字不足以判定）。
// 题干按 ocrText 的题号标记切；答案/解析按【行内数字链】切后【按顺序 zip】——
// 因为 ocrText 用试卷源编号(337-341)、aiAnswer 用 AI 自己的编号(1-5)，编号对不上，只能按序配对。
function splitRecordIntoQuestions(w) {
  if (!w) return [{ qText: '', answer: '', explain: '' }];
  const single = () => [{
    qText: getQuestionText(w),
    answer: getAnswerText(w),
    explain: (w && w.aiExplain) || ''
  }];

  const rawOcr = w.ocrText && String(w.ocrText).trim() ? stripStudentWork(w.ocrText) : '';
  const count = Math.max(0, parseInt(w.aiQuestionCount, 10) || 0);
  if (count === 1) return single();               // 权威计数明确单题 → 不拆
  if (!rawOcr) return single();                   // 没题干可拆

  const ocrMarks = scanQuestionMarkers(rawOcr);
  const bracketCount = ocrMarks.filter(mk => mk.kind === 'bracket').length;
  // 是否拆：有权威计数>1 就拆；否则要求 ≥2 个方括号题号（裸数字太容易误判小问）
  const shouldSplit = count > 1 ? ocrMarks.length >= 2 : bracketCount >= 2;
  if (!shouldSplit) return single();

  const qSegs = sliceByMarkers(rawOcr, ocrMarks);
  if (qSegs.length < 2) return single();

  // 答案 / 解析按行内数字链切段，不齐则多余子题留空
  const ansSegs = splitInlineNumbered(getAnswerText(w) || '');
  const expSegs = splitInlineNumbered((w.aiExplain) || '');
  const ansMulti = ansSegs.length >= qSegs.length;
  const expMulti = expSegs.length >= qSegs.length;

  return qSegs.map((seg, i) => ({
    qText: seg.text,
    // 答案/解析按序 zip；段数不足则首段全给第一题、其余留空（避免把整坨答案重复贴每题）
    answer: ansMulti ? (ansSegs[i] != null ? ansSegs[i] : '') : (i === 0 ? getAnswerText(w) : ''),
    explain: expMulti ? (expSegs[i] != null ? expSegs[i] : '') : (i === 0 ? ((w.aiExplain) || '') : '')
  }));
}
exports._splitRecordIntoQuestions = splitRecordIntoQuestions;

// 「强看图信号」：明确要求看图的词（如图/见图/坐标系/数轴/几何图…）。命中即这道题几乎一定配图。
// 与 FIGURE_REF_RE（含"图象/图像"等术语弱信号）区分：多候选归属时，强信号优先于弱信号，
// 避免「第N题:如图…坐标系」与「第M题:函数图象不经过…」都命中时，图被判给只是提了"图象"术语的邻题。
const STRONG_FIGURE_RE = /如图|图中|图示|看图|见图|右图|左图|下图|上图|图所示|坐标系|数轴|示意图|阴影|几何|三角形|四边形|平行四边形|梯形|扇形|统计图|条形图|柱状图|折线图|网格图|方格图/;
exports._STRONG_FIGURE_RE = STRONG_FIGURE_RE;

// 多子题时，一条记录只有一个 figureRect / 一张图形，决定这张图贴给哪道子题（绝不铺给多题）。
// 返回子题下标 [0, n)；无可判定信息时给 0（第一题）。
// figureRect.ny 是相对「整张多题图」的归一化坐标；多题在图中大致按题号顺序从上到下排列，
// 故图形框顶 ny 落在 [0,1) 的哪一段 → 对应第几道子题（iPos=floor(ny*n)）。
// 归属优先级：
//   1. 强看图信号(STRONG_FIGURE_RE)候选：恰好1个→它；多个→选离 iPos 最近的；
//   2. 没有强信号，再看弱信号(FIGURE_REF_RE，含"图象/图像"术语)候选：同样 1个→它 / 多个→最近；
//   3. 都没有 → iPos 纯几何估算；连 figureRect 也没有 → 第一题兜底。
// 关键：强信号压过弱信号——「如图…坐标系」的题优先于只提了「图象」术语的题拿到图。
function figureUnitIndex(subQs, figureRect) {
  const n = Array.isArray(subQs) ? subQs.length : 0;
  if (n <= 1) return 0;

  // 纵向位置估算 iPos（figureRect 有效时）。用框【顶部 ny】而非中心：图形总紧跟所属题干下方，
  // 框顶最贴近那道题；用中心会被过大的框高(nh)抬低，把图误判给下一道题。
  const r = figureRect;
  let iPos = null;
  if (r && Number.isFinite(r.ny)) {
    iPos = Math.max(0, Math.min(n - 1, Math.floor(r.ny * n)));
  }

  // 在一组候选里选：1 个直接返回；多个选离 iPos 最近的（无 iPos 取最靠前）。
  const pickFrom = (cands) => {
    if (cands.length === 1) return cands[0];
    if (iPos === null) return cands[0];
    let best = cands[0], bestDist = Math.abs(cands[0] - iPos);
    for (const c of cands) {
      const d = Math.abs(c - iPos);
      if (d < bestDist) { best = c; bestDist = d; }
    }
    return best;
  };

  const strong = [];
  const weak = [];
  for (let i = 0; i < n; i++) {
    const t = String(subQs[i].qText || '');
    if (STRONG_FIGURE_RE.test(t)) strong.push(i);
    else if (FIGURE_REF_RE.test(t)) weak.push(i);
  }
  if (strong.length) return pickFrom(strong);   // 强信号优先
  if (weak.length) return pickFrom(weak);        // 退弱信号
  return iPos !== null ? iPos : 0;               // 无候选 → 几何估算 / 兜底
}
exports._figureUnitIndex = figureUnitIndex;

// 把「记录列表」展开成「渲染单元(units)列表」：一条多题记录 → 多个 unit，单题记录 → 1 个 unit。
// 每个 unit 是原记录的浅拷贝，只覆盖 ocrText/aiAnswer/aiExplain 为对应子题的片段，
// 并把该记录已下载裁好的图形 buffer(_figureBuffer) 只挂到「图形归属」判定的那一个子题上——
// 其余子题不带图(文字化)。这样下游 groupByType / renderOneQ / getAnswerText / answerSpacePt
// 全部零改动即可复用。单题记录直接原样返回(===同一对象)，绝对零回归。
function buildRenderUnits(wrongs) {
  const units = [];
  (wrongs || []).forEach((w) => {
    const subs = splitRecordIntoQuestions(w);
    if (!subs || subs.length <= 1) {
      units.push(w); // 单题：原样透传，行为与旧版完全一致
      return;
    }
    // 多题：这条记录的图形(若有)只贴给其中一道子题
    const figIdx = w._figureBuffer ? figureUnitIndex(subs, w.figureRect) : -1;
    subs.forEach((sub, i) => {
      units.push({
        ...w,
        // 覆盖为子题片段；ocrText 作为该 unit 的题干正文（getQuestionText 会读它）
        ocrText: sub.qText,
        aiAnswer: sub.answer,
        answer: sub.answer ? '' : w.answer, // 有拆出的答案就用它，否则回退原 answer(仅首题保留)
        aiExplain: sub.explain,
        aiSteps: i === 0 ? w.aiSteps : null, // 步骤无法可靠按题拆，只挂第一题，避免每题重复整串
        // 图形 buffer 只给归属到的那道子题；其余子题清空 → 不贴图(文字化)
        _figureBuffer: i === figIdx ? w._figureBuffer : null,
        // 多题子题绝不走 legacy 整图回退(那会贴整张多题照片)——显式清空
        _imageBuffer: null,
        _croppedBuffer: null,
        _isSubQuestion: true
      });
    });
  });
  return units;
}
exports._buildRenderUnits = buildRenderUnits;

// 贴图时实际用的 buffer：优先裁剪图，回退原始整图（裁剪失败/未裁时）。
// 仅用于「未识别老题」的图为主回退分支（无 ocrText）。
function questionImageBuffer(w) {
  return (w && (w._croppedBuffer || w._imageBuffer)) || null;
}

// 这道题是否已被 AI 识别出题干（有 ocrText）。有 → 文字为主；无 → 走整图回退。
function hasOcrText(w) {
  return !!(w && w.ocrText && String(w.ocrText).trim());
}
exports._hasOcrText = hasOcrText;

// 去手写图「印前处理」：裁掉四周大片空白（纸面留白）+ 轻锐化/提对比让模糊文字更清楚。
// 布局不变（同一张去手写图，只是更紧凑、更清晰）。全程 fail-open：jimp 缺失/巨图/异常 → 退原图。
async function cropWhiteSpace(buf) {
  if (!Buffer.isBuffer(buf) || !buf.length) return { buffer: buf, cropped: false };
  let Jimp;
  try { Jimp = require('jimp'); }
  catch (e) { return { buffer: buf, cropped: false }; }
  // 巨图守门：只读文件头，不解码全图，防 OOM。
  const dim = peekImageDimensions(buf);
  if (dim && (dim.w > MAX_DECODE_PIXEL || dim.h > MAX_DECODE_PIXEL)) return { buffer: buf, cropped: false };
  let img;
  try { img = await Jimp.read(buf); }
  catch (e) { return { buffer: buf, cropped: false }; }
  const W = img.bitmap.width;
  const H = img.bitmap.height;
  if (!(W > 10 && H > 10)) return { buffer: buf, cropped: false };

  // 非白阈值 250（容忍轻微灰度 / 压缩噪点）
  const THRESHOLD = 250;
  const d = img.bitmap.data;
  const isWhite = (x, y) => {
    const i = (y * W + x) * 4;
    return d[i] >= THRESHOLD && d[i + 1] >= THRESHOLD && d[i + 2] >= THRESHOLD;
  };
  let top = 0, bottom = H - 1, left = 0, right = W - 1;
  for (; top < H; top++) { let c = false; for (let x = 0; x < W; x++) { if (!isWhite(x, top)) { c = true; break; } } if (c) break; }
  for (; bottom > top; bottom--) { let c = false; for (let x = 0; x < W; x++) { if (!isWhite(x, bottom)) { c = true; break; } } if (c) break; }
  for (; left < W; left++) { let c = false; for (let y = top; y <= bottom; y++) { if (!isWhite(left, y)) { c = true; break; } } if (c) break; }
  for (; right > left; right--) { let c = false; for (let y = top; y <= bottom; y++) { if (!isWhite(right, y)) { c = true; break; } } if (c) break; }

  // 四周留 2% 边距，别贴边切字
  const pad = Math.max(2, Math.round(Math.min(W, H) * 0.02));
  left = Math.max(0, left - pad);
  top = Math.max(0, top - pad);
  right = Math.min(W - 1, right + pad);
  bottom = Math.min(H - 1, bottom + pad);
  const cropW = right - left + 1;
  const cropH = bottom - top + 1;
  // 决定裁剪框：有大片空白就裁掉，否则用整图（仍做增清晰度）
  let cx = left, cy = top, cwBox = cropW, chBox = cropH;
  if ((cropW >= W - 2 && cropH >= H - 2) || !(cropW > 4 && cropH > 4)) {
    cx = 0; cy = 0; cwBox = W; chBox = H;
  }
  // 增清晰度：轻锐化（卷积核，权重和≈1 不改亮度）+ 轻提对比 + 高 JPEG 质量，让模糊文字边缘更利落。
  try {
    const out = await img.clone()
      .crop(cx, cy, cwBox, chBox)
      .convolute([[0, -0.3, 0], [-0.3, 2.2, -0.3], [0, -0.3, 0]])
      .contrast(0.1)
      .quality(95)
      .getBufferAsync(Jimp.MIME_JPEG);
    return { buffer: out, cropped: true };
  } catch (e) {
    return { buffer: buf, cropped: false };
  }
}
exports._cropWhiteSpace = cropWhiteSpace;

async function attachQuestionImages(wrongs, openid) {
  // 新口径分两类下载目标：
  //   A. 图形题：pickFigureSource 命中（夸克切图 figureFileID 或 原图+AI figureRect）→ 下载后裁出【图形】存 _figureBuffer，
  //      组卷时文字题干为正文、图形贴文字下方靠右。
  //   B. 未识别老题：没有图形源、又没 AI 题干(ocrText)、但有可贴的图 → 保留旧「图为主」回退，整图/按 rect 裁存 _croppedBuffer。
  //      （有 ocrText 的纯文字题不在此列：直接印文字、不下载。）
  const figureTargets = [];
  const legacyTargets = [];
  wrongs.forEach((w) => {
    const figSrc = pickFigureSource(w, openid);
    if (figSrc) { w._figSrc = figSrc; figureTargets.push(w); return; }
    // 没有图形源：仅「未识别(无 ocrText)且有可用图」才走整图回退；其余（已识别纯文字题）不下载。
    // ★ 一张多题照片(拆出 >1 子题)绝不走整图回退——那会把带手写的整页多题照片贴进去。
    const isMulti = splitRecordIntoQuestions(w).length > 1;
    if (!isMulti && !hasOcrText(w) && pickOwnedImageFileID(w, openid) && !isTextOnlyQuestion(w)) {
      legacyTargets.push(w);
    }
  });
  const targets = [...figureTargets, ...legacyTargets];
  if (!targets.length) return;
  let idx = 0;
  const CONCURRENCY = 5;
  async function worker() {
    while (idx < targets.length) {
      const w = targets[idx++];
      if (w._figSrc) {
        // A. 图形题：下载图形源 → 裁出图形（原图按 figureRect 裁；夸克切图只裁白边）→ _figureBuffer。
        const { fileID, crop } = w._figSrc;
        // 这条记录是不是「一张多题照片」：多题时绝不能在裁剪失败时贴整张原图
        //（那是带手写、含多道题的整页照片，正是用户抱怨的「贴的是错题图不是图形」）。
        const isMulti = splitRecordIntoQuestions(w).length > 1;
        try {
          const r = await cloud.downloadFile({ fileID });
          if (r && r.fileContent) {
            const buf = Buffer.isBuffer(r.fileContent) ? r.fileContent : Buffer.from(r.fileContent);
            try {
              const c = crop ? await cropBufferByRect(buf, crop) : await cropWhiteSpace(buf);
              if (c.cropped) {
                w._figureBuffer = c.buffer;                 // 真裁出图形 → 贴
              } else if (isMulti && crop) {
                w._cropError = 'multi_figure_crop_noop';    // 多题 + 原图没裁出 → 文字化，不贴整张照片
              } else {
                w._figureBuffer = buf;                      // 单题老行为 / 夸克预切图整张即图形 → 退整图
              }
            } catch (ce) {
              if (isMulti && crop) {
                w._cropError = ce && ce.message ? ce.message : 'multi_figure_crop_failed';
              } else {
                w._figureBuffer = buf;
                w._cropError = ce && ce.message ? ce.message : 'figure_crop_failed';
              }
            }
          }
        } catch (e) {
          w._imageError = e && e.message ? e.message : 'download_failed';
        }
        // ★ 诊断（组卷贴不出图时看这行）：图形源 / 是否多题 / 有没有裁出图 / 有没有报错。
        //   hasFigureBuffer:false + cropError 含 crop → jimp 没裁出来（多半是云端没装 jimp 可选依赖）。
        Log.info('[generatePaper] figure diag', JSON.stringify({
          wid: w._id,
          figSrcFileID: (w._figSrc && w._figSrc.fileID) || '',
          crop: (w._figSrc && w._figSrc.crop) || null,
          isMulti: splitRecordIntoQuestions(w).length > 1,
          hasFigureBuffer: !!w._figureBuffer,
          cropError: w._cropError || '',
          imageError: w._imageError || ''
        }));
        continue;
      }
      // B. 未识别老题：保留旧「图为主」回退。
      const fileID = pickOwnedImageFileID(w, openid);
      // 去手写图(erasedFileID)与切出的几何图(figureFileID)都已是「成品图」，整张贴、不再按原图 rect 裁。
      const preCropped = !!(w && fileID && (fileID === w.figureFileID || fileID === w.erasedFileID));
      try {
        const r = await cloud.downloadFile({ fileID });
        if (r && r.fileContent) {
          w._imageBuffer = Buffer.isBuffer(r.fileContent) ? r.fileContent : Buffer.from(r.fileContent);
          if (!preCropped) {
            try {
              const c = await cropBufferByRect(w._imageBuffer, w.rect);
              if (c.cropped) w._croppedBuffer = c.buffer;
            } catch (ce) {
              w._cropError = ce && ce.message ? ce.message : 'crop_failed';
            }
          } else {
            try {
              const c = await cropWhiteSpace(w._imageBuffer);
              if (c.cropped) w._croppedBuffer = c.buffer;
            } catch (ce) {
              w._cropError = ce && ce.message ? ce.message : 'trim_failed';
            }
          }
        }
      } catch (e) {
        w._imageError = e && e.message ? e.message : 'download_failed';
      }
    }
  }
  await Promise.all(Array.from({ length: Math.min(CONCURRENCY, targets.length) }, worker));
}

// 导出指纹：题目集合 + 设置 + 每题内容版本(updatedAt)。任一变化 → 指纹变 → 重新生成。
// RENDER_VERSION：渲染逻辑版本号。改了排版/拆题/贴图逻辑必须 +1，否则老 paper 的 exportHash
// 不变会命中缓存(paper.exportFileID)直接返回旧 PDF，用户看不到修复效果。
// v2 = 一张多题照片按题号拆成多道子题 + 图形只贴对应子题（2026-07 修复）。
// v3 = 放开去手写图作图形源（figureSource==='erased' 裁去手写图，贴出干净几何图）（2026-07）。
// v4 = 图形归属改用框顶 ny + 多候选选最近，修「图贴到邻题下面」（2026-07）。
// v5 = 图形归属强/弱看图信号分级：「如图/坐标系」强信号优先于「图象」术语弱信号（2026-07）。
const RENDER_VERSION = 5;
exports._RENDER_VERSION = RENDER_VERSION;
function computeExportHash(paper, wrongs) {
  const s = paper.settings || {};
  const sig = {
    v: RENDER_VERSION,
    wrongIds: paper.wrongIds || [],
    settings: {
      size: s.size, cols: s.cols, answerPos: s.answerPos, withAnswer: s.withAnswer,
      withScoreLine: s.withScoreLine, withImage: s.withImage,
      withExplain: s.withExplain, groupByType: s.groupByType
    },
    wrongs: wrongs.map(w => `${w._id}:${w.updatedAt ? +new Date(w.updatedAt) : 0}`)
  };
  return crypto.createHash('md5').update(JSON.stringify(sig)).digest('hex');
}

function renderPDF(paper, wrongs) {
  return new Promise((resolve, reject) => {
    try {
      const s = paper.settings || {};
      const size = ['A4', 'A5', 'B5'].includes(s.size) ? s.size : 'A4';
      const cols = Math.max(1, Math.min(4, parseInt(s.cols, 10) || 1));
      const answerPos = s.answerPos || (s.withAnswer === false ? '不显示' : '题后');
      const withScoreLine = s.withScoreLine !== false;
      const withImage = s.withImage === true;
      const withExplain = s.withExplain === true;
      // 默认开启按题型分大题（本轮新功能默认体验）
      const groupOn = s.groupByType !== false;
      const title = paper.title || '错题练习卷';

      // ★ 一张多题照片：把每条记录展开成「渲染单元」。单题记录原样透传(零回归)，
      // 多题记录拆成多道子题各自编号/留作答区，图形只贴到归属的那道子题。
      // 下面所有渲染/计数/分组一律基于 units，而非原始 wrongs。
      const units = buildRenderUnits(wrongs);

      const doc = new PDFDocument({
        size,
        margins: { top: 50, bottom: 60, left: 40, right: 40 },
        bufferPages: true,
        info: { Title: title, Author: '错题匠', Subject: '错题练习卷' }
      });

      if (HAS_FONT) {
        doc.registerFont('zh', FONT_PATH);
        doc.registerFont('zh-bold', HAS_BOLD ? FONT_BOLD_PATH : FONT_PATH);
        doc.font('zh');
      }

      const chunks = [];
      doc.on('data', c => chunks.push(c));
      doc.on('end', () => resolve(Buffer.concat(chunks)));
      doc.on('error', reject);

      const fullWidth = doc.page.width - doc.page.margins.left - doc.page.margins.right;
      const columnGap = cols > 1 ? 16 : 0;
      const columnWidth = Math.max(120, (fullWidth - columnGap * (cols - 1)) / cols);
      let currentColumn = 0;
      let contentTopY = doc.y;
      const colX = () => doc.page.margins.left + currentColumn * (columnWidth + columnGap);
      const resetColumnX = () => { doc.x = colX(); };
      const setFontReg = () => HAS_FONT && doc.font('zh');
      const setFontBold = () => HAS_FONT && doc.font('zh-bold');

      // ===== 卷头 =====
      setFontBold();
      doc.fontSize(20).fillColor('#1a1a1a').text(title, { align: 'center' });
      setFontReg();
      doc.fontSize(9).fillColor('#888').text('（错题匠 · 复习用 · 非原卷）', { align: 'center' });
      doc.moveDown(0.4);

      doc.fontSize(10).fillColor('#333')
         .text(`姓名：________  班级：______  得分：______  日期：______  共 ${units.length} 题`,
               { align: 'center' });
      doc.moveDown(0.3);

      if (withScoreLine) {
        const y = doc.y;
        doc.lineWidth(1).strokeColor('#1a1a1a')
           .moveTo(doc.page.margins.left, y)
           .lineTo(doc.page.width - doc.page.margins.right, y)
           .stroke();
        doc.moveDown(0.3);
      }
      doc.fontSize(9).fillColor('#888')
         .text('注意事项：请认真阅读题目，在题下横线上作答。保持卷面整洁，字迹清楚。');
      doc.moveDown(0.6);

      const bottomY = doc.page.height - doc.page.margins.bottom;
      contentTopY = doc.y;
      resetColumnX();

      function nextColumnOrPage() {
        if (currentColumn < cols - 1) {
          currentColumn += 1;
          doc.x = colX();
          doc.y = contentTopY;
        } else {
          doc.addPage();
          currentColumn = 0;
          doc.x = colX();
          doc.y = doc.page.margins.top;
          contentTopY = doc.y;
        }
      }

      function ensureQuestionSpace(minHeight) {
        if (doc.y > bottomY - minHeight) nextColumnOrPage();
        resetColumnX();
      }

      // 文字题干为正文时，把图形贴在文字下方、靠右——左侧留白给学生写答案。
      // figBuf 真实宽高估算缩放：宽 ≤ 列宽的 60%，高 ≤ 200pt，避免图占满整列。
      // 返回贴图实际占用高度（含上下小间距），供调用方累加 doc.y。fail-open：贴图抛错返回 0（不挪 y）。
      function drawFigureBelowText(figBuf) {
        const maxFigW = Math.max(80, Math.round(columnWidth * 0.6));
        const maxFigH = 200;
        const dim = peekImageDimensions(figBuf);
        let figW, figH;
        if (dim && dim.w > 0 && dim.h > 0) {
          const scale = Math.min(maxFigW / dim.w, maxFigH / dim.h, 1);
          figW = Math.max(40, Math.round(dim.w * scale));
          figH = Math.max(30, Math.round(dim.h * scale));
        } else {
          figW = Math.min(maxFigW, Math.round(columnWidth * 0.5));
          figH = Math.round(figW * 0.75);
        }
        try {
          const figX = colX() + (columnWidth - figW); // 靠右
          const figY = doc.y + 2;
          doc.image(figBuf, figX, figY, { fit: [figW, figH], align: 'right' });
          doc.y = figY + figH + 6;
          return figH + 8;
        } catch (_) {
          return 0; // 贴图失败：当作没图，后面照常留作答区
        }
      }

      function renderOneQ(w, idx) {
        const figBuf = withImage ? (w && w._figureBuffer) : null;
        const legacyImgBuf = questionImageBuffer(w); // 仅未识别老题会有
        const showLegacyImage = withImage && !figBuf && !!legacyImgBuf;
        const ans = getAnswerText(w);

        if (showLegacyImage) {
          // ── 未识别老题「图为主」回退：无 AI 题干(ocrText)时，整张图作题目本体（保持旧行为，不破坏旧卷）──
          const maxImgH = Math.max(160, Math.min(400, bottomY - contentTopY - 60));
          const dim = peekImageDimensions(legacyImgBuf);
          let drawnH;
          if (dim && dim.w > 0 && dim.h > 0) {
            const scale = Math.min(columnWidth / dim.w, maxImgH / dim.h);
            drawnH = Math.max(40, Math.round(dim.h * scale));
          } else {
            drawnH = Math.min(maxImgH, Math.round(columnWidth * 0.75));
          }
          ensureQuestionSpace(40 + drawnH + 24 + 20);
          setFontBold();
          const label = shortLabel(w);
          doc.fontSize(11).fillColor('#1a1a1a')
             .text(label ? `${idx}. ${label}` : `${idx}.`, colX(), doc.y, { width: columnWidth });
          setFontReg();
          try {
            const imageY = doc.y + 2;
            doc.image(legacyImgBuf, colX(), imageY, { fit: [columnWidth, maxImgH], align: 'center' });
            doc.y = imageY + drawnH + 6;
          } catch (_) {
            // 贴图失败兜底：退回 OCR 文字题干，至少别空着
            resetColumnX();
            setFontReg();
            doc.fontSize(11).fillColor('#1a1a1a').text(stripFigureNotes(getQuestionText(w)), { width: columnWidth });
          }
          // 图为主：图里已含原题作答空白，只留小间距
          doc.moveDown(0.3);
          doc.y += 24;
        } else {
          // ── 文字为主：题干文字作正文 ──
          // 预估高度：题干 + 图(若有) + 作答区，避免跨列/跨页切断。
          const figReserve = figBuf ? 200 : 0;
          ensureQuestionSpace(60 + figReserve + answerSpacePt(w));
          setFontBold();
          doc.fontSize(11).fillColor('#1a1a1a')
             .text(`${idx}. `, colX(), doc.y, { continued: true, width: columnWidth });
          setFontReg();
          // 贴图时才去掉【图：…】文字描述(图形会单独贴出)；不贴图则保留描述，
          // 至少让学生知道图长什么样，不丢图形信息(直接服务「要图形」的诉求兜底)。
          const qText = getQuestionText(w);
          doc.text(figBuf ? stripFigureNotes(qText) : qText, { width: columnWidth });
          // 图形紧跟题干文字下方、靠右
          if (figBuf) {
            resetColumnX();
            drawFigureBelowText(figBuf);
          }
          // 作答区: 按题型留空白（图在右、答案写左侧天然空出）
          doc.moveDown(0.3);
          doc.y += answerSpacePt(w);
        }

        if (answerPos === '题后' && ans) {
          resetColumnX();
          doc.fontSize(9).fillColor('#2a8d63').text(`【答案】${formatMultiAnswer(ans)}`, { width: columnWidth });
          doc.fillColor('#000');
        }
        doc.moveDown(0.7);
      }

      // ===== 题目区: 按题型分大题 =====
      let groups;
      if (groupOn && units.length) {
        groups = groupByType(units);
        groups.forEach((g, gi) => {
          const cn = CN_NUMS[gi] || String(gi + 1);
          ensureQuestionSpace(80);
          setFontBold();
          doc.fontSize(13).fillColor('#1a1a1a')
             .text(`${cn}、${g.label}（共 ${g.items.length} 题）`, { width: columnWidth });
          setFontReg();
          doc.moveDown(0.3);
          g.items.forEach(({ w, idx }) => {
            renderOneQ(w, idx);
          });
          doc.moveDown(0.4);
        });
      } else {
        units.forEach((w, i) => {
          renderOneQ(w, i + 1);
        });
      }

      // ===== 卷末答案 / 解析 (同样分组) =====
      // 仅在确有答案/解析可印时才另起一页，避免末尾凭空多一页空白「参考答案」。
      const hasAnyAnswer = units.some(w => getAnswerText(w) || (withExplain && w.aiExplain));
      if ((answerPos === '卷末' || withExplain) && hasAnyAnswer) {
        doc.addPage();
        currentColumn = 0;
        doc.x = doc.page.margins.left;
        contentTopY = doc.y;
        setFontBold();
        doc.fontSize(16).fillColor('#1a1a1a')
           .text(withExplain ? '参考答案与解析' : '参考答案', { align: 'center' });
        setFontReg();
        doc.moveDown(0.5);

        function renderAnsLine(w, idx) {
          const ans = getAnswerText(w);
          doc.fontSize(11).fillColor('#333').text(`${idx}. ${formatMultiAnswer(ans) || '—'}`, { width: fullWidth });
          if (withExplain && w.aiExplain) {
            doc.fontSize(10).fillColor('#666')
               .text(`   【解析】${formatMultiAnswer(w.aiExplain)}`, { width: fullWidth });
          }
          if (withExplain && w.aiSteps && w.aiSteps.length) {
            doc.fontSize(10).fillColor('#666').text('   【步骤】');
            w.aiSteps.forEach((st, k) => {
              doc.fontSize(10).text(`     ${k + 1}) ${st}`, { width: fullWidth });
            });
          }
          doc.fillColor('#000');
          doc.moveDown(0.4);
        }

        if (groupOn && units.length) {
          const grps = groups || groupByType(units);
          grps.forEach((g, gi) => {
            const cn = CN_NUMS[gi] || String(gi + 1);
            if (doc.y > bottomY - 60) doc.addPage();
            setFontBold();
            doc.fontSize(12).fillColor('#1a1a1a').text(`${cn}、${g.label}`);
            setFontReg();
            doc.moveDown(0.2);
            g.items.forEach(({ w, idx }) => {
              if (doc.y > bottomY - 40) doc.addPage();
              renderAnsLine(w, idx);
            });
            doc.moveDown(0.4);
          });
        } else {
          units.forEach((w, i) => {
            if (doc.y > bottomY - 40) doc.addPage();
            renderAnsLine(w, i + 1);
          });
        }
      }

      // ===== 每页底部水印 + 页码 =====
      const range = doc.bufferedPageRange();
      for (let p = range.start; p < range.start + range.count; p++) {
        doc.switchToPage(p);
        const footerY = doc.page.height - 30;
        setFontReg();
        doc.fontSize(9).fillColor('#999')
           .text(`错题匠 · 复习用 · 非原卷 · v${RENDER_VERSION}`,
                  doc.page.margins.left, footerY,
                  { width: fullWidth, align: 'center' });
        doc.fontSize(8).fillColor('#999')
           .text(`${p + 1} / ${range.count}`,
                  doc.page.margins.left, footerY + 14,
                  { width: fullWidth, align: 'center' });
      }

      doc.end();
    } catch (e) {
      reject(e);
    }
  });
}
// 每日渲染配额（2026-09 审计 P2）：PDF 渲染 + 批量图片下载是成本放大点，原先只有
// 3s/2 限速 + VIP 门，理论上单账号可日刷数万次。默认 200/日（比组卷 50/日宽松，
// 正常用户一天用不完）；PAPER_RENDER_DAILY_LIMIT=0 显式关闭。命中缓存的重复生成不占额。
const RENDER_DAILY_LIMIT = (() => {
  const n = Number(process.env.PAPER_RENDER_DAILY_LIMIT);
  return Number.isFinite(n) && n >= 0 ? n : 200;
})();

exports._renderPDF = renderPDF;

// ---------- 打印设置落库（papers 收紧为客户端只读后的唯一写入口） ----------

// print 页 paper-settings 组件的取值域：白名单外的值整体拒绝，未知键静默丢弃
// （容忍「前端新增了设置项、云函数还没部署」的版本差），防止借这条通道往 papers
// 文档灌任意字段（该集合其余字段客户端已不可写）。
const PRINT_SETTINGS_RULES = {
  size: { type: 'string', values: ['A4', 'A5'] },
  cols: { type: 'int', min: 1, max: 2 },
  answerPos: { type: 'string', values: ['题后', '卷末', '不显示'] },
  copies: { type: 'int', min: 1, max: 99 },
  withAnswer: { type: 'bool' },
  withScoreLine: { type: 'bool' },
  withImage: { type: 'bool' },
  figureErase: { type: 'bool' },
  withExplain: { type: 'bool' },
  groupByType: { type: 'bool' }
};

function sanitizePrintSettings(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) return null;
  const out = {};
  for (const key of Object.keys(PRINT_SETTINGS_RULES)) {
    if (!(key in input)) continue;
    const rule = PRINT_SETTINGS_RULES[key];
    const v = input[key];
    if (rule.type === 'bool') {
      if (typeof v !== 'boolean') return null;
      out[key] = v;
    } else if (rule.type === 'int') {
      if (typeof v !== 'number' || !Number.isInteger(v) || v < rule.min || v > rule.max) return null;
      out[key] = v;
    } else {
      if (typeof v !== 'string' || !rule.values.includes(v)) return null;
      out[key] = v;
    }
  }
  return Object.keys(out).length ? out : null;
}

async function updatePaperSettings(event, openid) {
  const paperId = String((event && event.paperId) || '').slice(0, 64);
  const settings = sanitizePrintSettings(event && event.settings);
  if (!paperId) return { ok: false, code: 'missing_param', msg: '缺 paperId' };
  if (!settings) return { ok: false, code: 'invalid_param', msg: 'settings 不合法' };
  const pr = await db.collection('papers').doc(paperId).get().catch(() => null);
  const paper = pr && pr.data;
  if (!paper) return { ok: false, code: 'not_found', msg: 'paper 不存在' };
  if (paper._openid !== openid) return { ok: false, code: 'permission_denied', msg: '无权限' };
  const r = await db.collection('papers')
    .where({ _id: paperId, _openid: openid })
    .update({ data: { settings } });
  if (!r || !r.stats || r.stats.updated === 0) {
    return { ok: false, code: 'update_failed', msg: '保存失败，请稍后重试' };
  }
  return { ok: true, settings };
}
exports._sanitizePrintSettings = sanitizePrintSettings;

exports.main = async (event) => {
  const { paperId } = event;
  const openid = cloud.getWXContext().OPENID;
  if (!openid) return { ok: false, code: 'unauthenticated', msg: '未登录' };

  // op=updateSettings：只保存打印设置，不走 VIP 门禁 / PDF 流程。
  // 存偏好是零成本操作，与 generatePaper 的 VIP 权益解耦；注销中照拒。
  if (event && event.op === 'updateSettings') {
    const blocked = await guardNotDeleting(db, openid);
    if (blocked) return blocked;
    if (!await RL.allow(db, 'paperSettings:' + openid, 1000, 5)) {
      return { ok: false, code: 'rate_limited', msg: '操作过于频繁' };
    }
    return updatePaperSettings(event, openid);
  }

  // 2026-06-12 全功能 VIP 门禁（新用户 3 天试用）：_shared/vip-gate，VIP_GATE_DISABLED=1 急停
  const vipGate = await require('./_shared/vip-gate').requireVipOrTrial(db, openid);
  if (vipGate) return vipGate;
  if (!paperId) return { ok: false, code: 'missing_param', msg: '缺 paperId' };

  const _agBlocked = await guardNotDeleting(db, openid);
  if (_agBlocked) return _agBlocked;

  if (!await RL.allow(db, 'generatePaper:' + openid, 3000, 2)) {
    return { ok: false, code: 'rate_limited', msg: '操作过于频繁' };
  }

  // 1. 拉 paper
  const pr = await db.collection('papers').doc(paperId).get().catch(() => null);
  const paper = pr && pr.data;
  if (!paper) return { ok: false, code: 'not_found', msg: 'paper 不存在' };
  if (paper._openid !== openid) return { ok: false, code: 'permission_denied', msg: '无权限' };

  // 2. 拉错题 (含 ocrText / aiAnswer / aiExplain / aiSteps / questionType)
  const wrongIds = paper.wrongIds || [];
  let wrongs = [];
  if (wrongIds.length) {
    for (let i = 0; i < wrongIds.length; i += 100) {
      const slice = wrongIds.slice(i, i + 100);
      const r = await db.collection('wrongs')
        .where({ _id: _.in(slice), _openid: openid })
        .field({
          _id: true, title: true, subject: true, grade: true,
          ocrText: true, answer: true, aiAnswer: true,
          aiExplain: true, aiSteps: true, aiQuestionCount: true,
          questionType: true, source: true,
          imageFileID: true, erasedFileID: true, figureFileID: true, figureRect: true, figureSource: true, rect: true, updatedAt: true
        })
        .get();
      wrongs.push(...(r.data || []));
    }
    const idx = new Map(wrongIds.map((id, i) => [id, i]));
    wrongs.sort((a, b) =>
      (idx.get(a._id) != null ? idx.get(a._id) : wrongIds.length) -
      (idx.get(b._id) != null ? idx.get(b._id) : wrongIds.length)
    );
  }

  // 字体未配置时早返, 避免生成 "中文全方框" 的坏 PDF
  // (微信 wx.openDocument 会把这种 PDF 当文件损坏)
  if (!HAS_FONT) {
    return {
      ok: false,
      code: 'font_missing',
      msg: 'PDF 中文字体未配置，无法生成可读试卷。请在 cloudfunctions/generatePaper/fonts/ 放 NotoSansSC-Regular.ttf 后重新部署 generatePaper。详见 fonts/README.md。'
    };
  }

  // ★ 命中缓存：题目与设置都没变 → 直接复用上次的 PDF，省掉下载图片/渲染/上传/下载
  // （预览→下载→分享 常是同一份，重复生成是"预览 PDF 卡顿"的主因）
  const exportHash = computeExportHash(paper, wrongs);
  if (paper.exportFileID && paper.exportHash === exportHash) {
    return {
      ok: true, fileID: paper.exportFileID, count: wrongs.length,
      authDownload: true, cached: true, fontMissing: !HAS_FONT
    };
  }

  // 渲染配额扣减（缓存命中已提前返回，不会到这里）。失败路径经 refundRender 退回。
  let refundRender = async () => {};
  if (RENDER_DAILY_LIMIT > 0) {
    const renderDate = cnDayKey();
    const renderRefundKey = `render-${Date.now()}-${Math.random().toString(36).slice(2, 12)}`;
    const renderCap = await chargeDailyQuota(db, { openid, key: 'render', limit: RENDER_DAILY_LIMIT });
    if (!renderCap.ok) {
      if (renderCap.code === 'quota_exhausted') {
        return { ok: false, code: 'render_over_limit', msg: renderCap.msg || '今日试卷生成次数已达上限' };
      }
      return { ok: false, code: renderCap.code || 'quota_busy', msg: renderCap.msg || '额度繁忙，请稍后重试' };
    }
    refundRender = () => QuotaRefund.refund(db, openid, renderDate, renderRefundKey, { bucketDocId: `${openid}_render_${renderDate}` });
  }

  if (paper.settings && paper.settings.withImage === true) {
    await attachQuestionImages(wrongs, openid);
  }

  // 3. 清旧 PDF（exportFileID 在 papers 客户端可直写的字段里，删前校验归属，
  //    防止伪造的他人 fileID 被交给 deleteFile；校验不过按无旧文件处理，第 6 步会直接覆盖）
  if (paper.exportFileID && isOwnedPathStrict(paper.exportFileID, openid)) {
    await cloud.deleteFile({ fileList: [paper.exportFileID] }).catch(() => {});
  }

  // 4. 渲染 PDF
  let pdfBuf;
  try {
    pdfBuf = await renderPDF(paper, wrongs);
  } catch (e) {
    await refundRender();
    return { ok: false, code: 'pdf_render_failed', msg: 'PDF 生成失败: ' + (e && e.message || e) };
  }

  // 5. 上传云存储
  const ts = Date.now();
  const cloudPath = `papers/${openid}/${paperId}-${ts}.pdf`;
  let up;
  try {
    up = await cloud.uploadFile({ cloudPath, fileContent: pdfBuf });
  } catch (e) {
    await refundRender();
    return { ok: false, code: 'upload_failed', msg: '上传失败: ' + (e && e.message || e) };
  }

  // 6. 回写 paper.exportFileID
  try {
    await db.collection('papers').doc(paperId).update({
      data: { exportFileID: up.fileID, exportHash, exportAt: db.serverDate(), exportFormat: 'pdf' }
    });
  } catch (e) { /* 回写失败不阻断 */ }

  return {
    ok: true,
    fileID: up.fileID,
    count: wrongs.length,
    authDownload: true,
    fontMissing: !HAS_FONT
  };
};
