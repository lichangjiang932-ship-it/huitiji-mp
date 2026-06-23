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
const { assertNotDeleting } = require('./_shared/account-guard');
// 巨图守门：解码前先 peek 文件头，单边超过 MAX_DECODE_PIXEL 跳过裁剪 → 贴整图，防 jimp 解码 OOM
const { peekImageDimensions, MAX_DECODE_PIXEL } = require('./_shared/image-peek');

// === 题型分组（与远程 HTML 版 contract 一致, 供 tests 取 _groupByType/_TYPE_ORDER）===
const TYPE_ORDER = ['单选','多选','判断','填空','计算','应用','解答','阅读','作文','其他'];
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

// 老数据兜底：早期提取无禁令，AI 把学生手写解答也并入了 ocrText
// （如 MiMo 标注的「你的解题过程(部分识别)」）。组卷是给学生重做的，题干里绝不能带答案。
// 命中明确的「学生作答」起始标记 → 截断其后全部内容；标记很保守
// （印刷题干几乎不会出现「你的/我的/学生+解题/解答」或「(部分识别)」），避免误删正文。
function stripStudentWork(text) {
  const s = String(text || '');
  const i = s.search(/(?:你的|我的|学生)\s*解[题答]|解[题答]过程\s*[（(]\s*部分识别/);
  return (i > 0 ? s.slice(0, i) : s).trim();
}
exports._stripStudentWork = stripStudentWork;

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
const { isOwnedPath } = require('./_shared/path-guard');

function pickOwnedImageFileID(w, openid) {
  // 夸克裁出的几何图优先（已是裁好的题图，组卷直接贴）；其次去手迹图、原图。
  const figure = w && w.figureFileID;
  if (figure && isOwnedPath(figure, openid)) return figure;
  const erased = w && w.erasedFileID;
  if (erased && isOwnedPath(erased, openid)) return erased;
  const original = w && w.imageFileID;
  if (original && isOwnedPath(original, openid)) return original;
  return '';
}

exports._pickOwnedImageFileID = pickOwnedImageFileID;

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
    console.warn('[generatePaper] jimp 未安装（optional），贴整图:', e && e.message);
    return { buffer: buf, cropped: false };
  }
  // 巨图守门：只读文件头，不解码全图。单边 > MAX_DECODE_PIXEL 跳过裁剪贴整图，防 jimp 解码 OOM。
  const dim = peekImageDimensions(buf);
  if (dim && (dim.w > MAX_DECODE_PIXEL || dim.h > MAX_DECODE_PIXEL)) {
    console.warn('[generatePaper] 图片过大跳过裁剪 (', dim.w, 'x', dim.h, ')');
    return { buffer: buf, cropped: false };
  }
  let img;
  try { img = await Jimp.read(buf); }
  catch (e) {
    console.warn('[generatePaper] Jimp.read 失败，贴整图:', e && e.message);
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
    console.warn('[generatePaper] crop 失败，贴整图:', e && e.message);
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

// 贴图时实际用的 buffer：优先裁剪图，回退原始整图（裁剪失败/未裁时）。
function questionImageBuffer(w) {
  return (w && (w._croppedBuffer || w._imageBuffer)) || null;
}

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
  // 限流并发下载（原来逐张串行，N 道带图就要 N 个网络往返，是生成 PDF 的大头）。
  // 第二档分流：纯文字题（有实质 ocrText、非图形依赖、题干无引用图线索）直接不下载/不贴图，得到干净印刷题。
  const targets = wrongs.filter(w => pickOwnedImageFileID(w, openid) && !isTextOnlyQuestion(w));
  if (!targets.length) return;
  let idx = 0;
  const CONCURRENCY = 5;
  async function worker() {
    while (idx < targets.length) {
      const w = targets[idx++];
      const fileID = pickOwnedImageFileID(w, openid);
      // 夸克去手写图(erasedFileID)与切出的几何图(figureFileID)都已是「成品图」，整张贴、不再按原图 rect 裁：
      // 去手写默认带自动矫正/裁切，尺寸朝向已变，按「相对原图的 rect」裁会错位。只有原图(imageFileID)才按 rect 裁。
      const preCropped = !!(w && fileID && (fileID === w.figureFileID || fileID === w.erasedFileID));
      try {
        const r = await cloud.downloadFile({ fileID });
        if (r && r.fileContent) {
          w._imageBuffer = Buffer.isBuffer(r.fileContent) ? r.fileContent : Buffer.from(r.fileContent);
          // 第一档：按用户框选 rect 裁出「这道题」，去掉框外的手写笔记/旁题/背景。
          // cropBufferByRect 全程 fail-open：rect 非法 / jimp 缺失 / 巨图 / 抛异常 → cropped:false，贴图处回退整图。
          if (!preCropped) {
            try {
              const c = await cropBufferByRect(w._imageBuffer, w.rect);
              if (c.cropped) w._croppedBuffer = c.buffer;
            } catch (ce) {
              w._cropError = ce && ce.message ? ce.message : 'crop_failed';
            }
          } else {
            // 去手写图/几何图：裁掉四周大片空白（纸面留白），组卷贴得更紧凑。fail-open。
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
function computeExportHash(paper, wrongs) {
  const s = paper.settings || {};
  const sig = {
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
         .text(`姓名：________  班级：______  得分：______  日期：______  共 ${wrongs.length} 题`,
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

      function renderOneQ(w, idx) {
        const imgBuf = questionImageBuffer(w);
        const showImage = withImage && !!imgBuf;
        const ans = getAnswerText(w);

        if (showImage) {
          // ── 图为主：有干净题图(去手写后的整图/题图)时，整张大图作题目本体，不再渲染 OCR 文字题干 ──
          // 贴合「用去手写图作组卷图」：题干里的【图：…】等文字描述一律不印，图即题目。
          // 单图最高占 ~400pt（约半页）：不再让单题图撑满整列、页底留大片空白。
          const maxImgH = Math.max(160, Math.min(400, bottomY - contentTopY - 60));
          // 先按真实宽高估算贴图后高度，再按它预留空间——避免一律按 maxImgH(整列高)预留，
          // 让短图也独占一页、页底大片空白甚至多出空白页（这就是「很多空白页」的根因）。
          const dim = peekImageDimensions(imgBuf);
          let drawnH;
          if (dim && dim.w > 0 && dim.h > 0) {
            const scale = Math.min(columnWidth / dim.w, maxImgH / dim.h);
            drawnH = Math.max(40, Math.round(dim.h * scale));
          } else {
            // 拿不到尺寸时别按整列高兜底（会让"未知尺寸图"独占一页），取保守中等值。
            drawnH = Math.min(maxImgH, Math.round(columnWidth * 0.75));
          }
          // 图为主：去手写图里已含原题的作答空白（横线/选项），不再额外加大段作答区，只留小间距，
          // 这样图贴得更紧、页底不留大片空白（减少空白页）。
          ensureQuestionSpace(40 + drawnH + 24 + 20);
          setFontBold();
          const label = shortLabel(w);
          doc.fontSize(11).fillColor('#1a1a1a')
             .text(label ? `${idx}. ${label}` : `${idx}.`, colX(), doc.y, { width: columnWidth });
          setFontReg();
          try {
            const imageY = doc.y + 2;
            doc.image(imgBuf, colX(), imageY, { fit: [columnWidth, maxImgH], align: 'center' });
            doc.y = imageY + drawnH + 6;
          } catch (_) {
            // 贴图失败兜底：退回 OCR 文字题干，至少别空着
            resetColumnX();
            setFontReg();
            doc.fontSize(11).fillColor('#1a1a1a').text(stripFigureNotes(getQuestionText(w)), { width: columnWidth });
          }
        } else {
          // ── 纯文字题：渲染 OCR 题干 ──
          ensureQuestionSpace(60 + answerSpacePt(w));
          setFontBold();
          doc.fontSize(11).fillColor('#1a1a1a')
             .text(`${idx}. `, colX(), doc.y, { continued: true, width: columnWidth });
          setFontReg();
          doc.text(getQuestionText(w), { width: columnWidth });
        }

        // 作答区: 纯文字题按题型留空白；图为主题去手写图里已含作答空白，只留小间距，避免页底大片空白
        doc.moveDown(0.3);
        doc.y += showImage ? 24 : answerSpacePt(w);
        if (answerPos === '题后' && ans) {
          resetColumnX();
          doc.fontSize(9).fillColor('#2a8d63').text(`【答案】${formatMultiAnswer(ans)}`, { width: columnWidth });
          doc.fillColor('#000');
        }
        doc.moveDown(0.7);
      }

      // ===== 题目区: 按题型分大题 =====
      let groups;
      if (groupOn && wrongs.length) {
        groups = groupByType(wrongs);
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
        wrongs.forEach((w, i) => {
          renderOneQ(w, i + 1);
        });
      }

      // ===== 卷末答案 / 解析 (同样分组) =====
      // 仅在确有答案/解析可印时才另起一页，避免末尾凭空多一页空白「参考答案」。
      const hasAnyAnswer = wrongs.some(w => getAnswerText(w) || (withExplain && w.aiExplain));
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

        if (groupOn && wrongs.length) {
          const grps = groups || groupByType(wrongs);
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
          wrongs.forEach((w, i) => {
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
           .text('错题匠 · 复习用 · 非原卷',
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
exports._renderPDF = renderPDF;

exports.main = async (event) => {
  const { paperId } = event;
  const openid = cloud.getWXContext().OPENID;
  if (!openid) return { ok: false, code: 'unauthenticated', msg: '未登录' };
  // 2026-06-12 全功能 VIP 门禁（新用户 3 天试用）：_shared/vip-gate，VIP_GATE_DISABLED=1 急停
  const vipGate = await require('./_shared/vip-gate').requireVipOrTrial(db, openid);
  if (vipGate) return vipGate;
  if (!paperId) return { ok: false, code: 'missing_param', msg: '缺 paperId' };

  try { await assertNotDeleting(db, openid); }
  catch (e) { return { ok: false, code: e.code || 'account_deleting', msg: '账号正在注销中，请稍后重试' }; }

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
          aiExplain: true, aiSteps: true,
          questionType: true, source: true,
          imageFileID: true, erasedFileID: true, figureFileID: true, rect: true, updatedAt: true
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

  if (paper.settings && paper.settings.withImage === true) {
    await attachQuestionImages(wrongs, openid);
  }

  // 3. 清旧 PDF
  if (paper.exportFileID) {
    await cloud.deleteFile({ fileList: [paper.exportFileID] }).catch(() => {});
  }

  // 4. 渲染 PDF
  let pdfBuf;
  try {
    pdfBuf = await renderPDF(paper, wrongs);
  } catch (e) {
    return { ok: false, code: 'pdf_render_failed', msg: 'PDF 生成失败: ' + (e && e.message || e) };
  }

  // 5. 上传云存储
  const ts = Date.now();
  const cloudPath = `papers/${openid}/${paperId}-${ts}.pdf`;
  let up;
  try {
    up = await cloud.uploadFile({ cloudPath, fileContent: pdfBuf });
  } catch (e) {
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
