// pages/preview/helpers/save-pipeline.js · P3-3 拆分
// 把 onPicked 里的"上传 + 多页/单图 addWrong 循环 + ensure book"业务流抽出来
//
// 业务语义保持不变：
//   - 多页：并行上传 → 串行 addWrong（addWrong 依赖 fileID 入库）
//   - 单图：上传 1 次 → 对每个 rect 调一次 addWrong
//   - bookId 为空：按《<科目><年级>错题试卷》ensure 一本 → moveWrong 归档 → syncCount
//   - bookId 非空：仅 syncCount
//
// 抽出来后调用方可以聚焦在 setData / loading / 路由 这三件事

const GT = require('./grade-text.js');
const Streak = require('../../../utils/streak.js');
const Log = require('../../../utils/log.js');
const R = require('../../../utils/routes.js');
const AISolve = require('../../../utils/ai-solve.js');

function clamp01(n) {
  return Math.max(0, Math.min(1, n));
}

function roundNorm(n) {
  return Math.round(n * 1000000) / 1000000;
}

function withRectCropMeta(rect, canvasW, canvasH) {
  const out = { ...(rect || {}) };
  const cw = Number(canvasW);
  const ch = Number(canvasH);
  const x = Number(out.x);
  const y = Number(out.y);
  const w = Number(out.w);
  const h = Number(out.h);
  if (!(cw > 0 && ch > 0 && Number.isFinite(x) && Number.isFinite(y) && w > 0 && h > 0)) {
    return out;
  }
  const left = clamp01(x / cw);
  const top = clamp01(y / ch);
  const right = clamp01((x + w) / cw);
  const bottom = clamp01((y + h) / ch);
  out.nx = roundNorm(left);
  out.ny = roundNorm(top);
  out.nw = roundNorm(Math.max(0, right - left));
  out.nh = roundNorm(Math.max(0, bottom - top));
  return out;
}

/**
 * 多图保存：fids 并行上传 → addWrong 串行入库
 * @param {object} C   - utils/cloud.js
 * @param {string[]} pages - 本地图片路径数组
 * @param {object} ctx - { bookId, subject, gradeStr, gradeMeta, sharedLabel }
 * @returns {Promise<{ids:string[], firstFileID:string}>}
 */
async function saveMultiPages(C, pages, ctx) {
  const { bookId, subject, gradeStr, gradeMeta, sharedLabel, school, sourceType, examType, year, onStage } = ctx;
  const ids = [];
  const pairs = [];
  if (onStage) onStage(2); // 上传云端
  const fids = await Promise.all(pages.map(p => C.uploadImage(p, 'wrong')));
  const firstFileID = fids[0] || '';
  if (onStage) onStage(3); // 识别入库
  for (let i = 0; i < fids.length; i++) {
    const title = GT.pagedTitle(sharedLabel, i, pages.length);
    const rsp = await C.call('addWrong', {
      bookId,
      subject,
      grade: gradeStr,
      gradeBase: gradeMeta.gradeBase,
      term: gradeMeta.term,
      imageFileID: fids[i],
      title,
      source: '跨页',
      school: school || '',
      sourceType: sourceType || '',
      examType: examType || '',
      year: year || '',
      rect: { x: 0, y: 0, w: 0, h: 0 }
    });
    if (rsp && rsp.id) { ids.push(rsp.id); pairs.push({ id: rsp.id, fileID: fids[i], manualTitle: title }); }
  }
  // ★ 学习激励：录入成功即触发「初次录入」徽章（recordFirstWrong 幂等，仅首次写入）
  if (ids.length) { try { Streak.recordFirstWrong(); Streak.recordSubject(subject); } catch (e) { Log.warn('[save-pipeline] saveMultiPages 失败', e); } }
  return { ids, firstFileID, pairs };
}

/**
 * 单图多 rect 保存：先上传 1 次，再对每个 rect 调 addWrong
 * @returns {Promise<{ids:string[], firstFileID:string}>}
 */
async function saveSingleRects(C, imgSrc, rects, ctx) {
  const { bookId, subject, gradeStr, gradeMeta, canvasW, canvasH, school, sourceType, examType, year, onStage } = ctx;
  const ids = [];
  const pairs = [];
  if (onStage) onStage(2); // 上传云端
  const fileID = await C.uploadImage(imgSrc, 'wrong');
  if (onStage) onStage(3); // 识别入库
  for (const r of rects) {
    const title = r.label || '';
    const rect = withRectCropMeta(r, canvasW, canvasH);
    const rsp = await C.call('addWrong', {
      bookId,
      subject,
      grade: gradeStr,
      gradeBase: gradeMeta.gradeBase,
      term: gradeMeta.term,
      imageFileID: fileID,
      title,
      source: '框选',
      school: school || '',
      sourceType: sourceType || '',
      examType: examType || '',
      year: year || '',
      rect
    });
    if (rsp && rsp.id) { ids.push(rsp.id); pairs.push({ id: rsp.id, fileID, manualTitle: title, rect }); }
  }
  if (ids.length) { try { Streak.recordFirstWrong(); Streak.recordSubject(subject); } catch (e) { Log.warn('[save-pipeline] saveSingleRects 失败', e); } }
  return { ids, firstFileID: fileID, pairs };
}

/**
 * 框选=真裁剪：每个框已在前端裁成单独的临时图（整张就是这道题）。
 * 这里每张各自上传 + addWrong，不再存 rect（无需组卷时再裁）→ 框选所见即所得，
 * 去手写/组卷都只针对这道题，不会被整页去手写图盖过。
 * @param {object} C
 * @param {{tempFilePath:string,label?:string}[]} crops
 * @param {object} ctx - 同 saveSingleRects 的 ctx
 * @returns {Promise<{ids:string[], firstFileID:string, pairs:object[]}>}
 */
async function saveCroppedRects(C, crops, ctx) {
  const { bookId, subject, gradeStr, gradeMeta, school, sourceType, examType, year, onStage } = ctx;
  const ids = [];
  const pairs = [];
  let firstFileID = '';
  let stagedSave = false;
  if (onStage) onStage(2); // 上传云端
  for (const c of (crops || [])) {
    if (!c || !c.tempFilePath) continue;
    const fileID = await C.uploadImage(c.tempFilePath, 'wrong');
    if (!firstFileID) firstFileID = fileID;
    if (onStage && !stagedSave) { onStage(3); stagedSave = true; } // 首张上传完 → 识别入库
    const title = c.label || '';
    const rsp = await C.call('addWrong', {
      bookId,
      subject,
      grade: gradeStr,
      gradeBase: gradeMeta.gradeBase,
      term: gradeMeta.term,
      imageFileID: fileID,
      title,
      source: '框选',
      school: school || '',
      sourceType: sourceType || '',
      examType: examType || '',
      year: year || '',
      // 已裁好，整张图就是这道题 → 不传裁剪框（组卷直接整张贴）
      rect: { x: 0, y: 0, w: 0, h: 0 }
    });
    if (rsp && rsp.id) { ids.push(rsp.id); pairs.push({ id: rsp.id, fileID, manualTitle: title }); }
  }
  if (ids.length) { try { Streak.recordFirstWrong(); Streak.recordSubject(subject); } catch (e) { Log.warn('[save-pipeline] saveCroppedRects 失败', e); } }
  return { ids, firstFileID, pairs };
}

/**
 * 若 bookId 为空，按默认命名 ensure 一本，再把刚存入的 wrongs move 进去
 * @returns {Promise<string>} 最终 bookId（成功 ensure 时返回新 id；失败返回 ''）
 */
async function ensureDefaultBook(C, { subject, gradeStr, gradeMeta, ids }) {
  try {
    const bookName = GT.defaultBookName(subject, gradeStr);
    const cr = await C.call('bookOps', {
      op: 'add',
      name: bookName,
      subject,
      subjects: [subject],
      grade: gradeStr,
      gradeBase: gradeMeta.gradeBase,
      term: gradeMeta.term
    });
    if (cr && (cr._id || cr.id)) {
      const newBookId = cr._id || cr.id;
      // 把这一批 wrongs 赋给新 book：走 moveWrong（C2 后 updateWrong 不再接受 bookId）
      try { await C.call('moveWrong', { ids, targetBookId: newBookId }); } catch (e) { /* 静默 */ }
      C.call('bookOps', { op: 'syncCount', id: newBookId }).catch(() => {});
      return newBookId;
    }
  } catch (e) { /* 静默 */ }
  return '';
}

/**
 * 保存后路由：有 bookId → 跳 book 详情；无 → 跳 success
 */
function routeAfterSave({ bookId, subject, gradeStr, rectCount }) {
  if (bookId) {
    const bookName = GT.defaultBookName(subject, gradeStr);
    wx.redirectTo({ url: R.book(bookId, { name: bookName, subject }) });
  } else {
    wx.redirectTo({ url: R.success({ count: rectCount, bookId: 'all', subject, grade: gradeStr }) });
  }
}

/**
 * 试题提取：两条通道，由 EXTRACT_CHANNEL 选；preview.js 只认下方 dispatcher fillExtractTitles，
 * 切通道改这一个常量即可。
 *   'quark'(当前默认)：夸克图像去手写一调到位——返回去手写后的「干净整页图」(含题干+几何图)，
 *                      存 erasedFileID 作组卷图(组卷按 rect 裁)，无需单独裁几何图。不调 AI、不写讲题。
 *   'ai'             ：百度去手迹 → DeepSeek 两段式生成题面与完整讲解。
 */
const { pMap } = require('../../../utils/p-map.js');
const AI_CONCURRENCY = 2;
// 切「试题提取」通道：'quark' | 'ai'。当前默认夸克，仅主动讲题时使用 DeepSeek。
const EXTRACT_CHANNEL = 'quark';

function pickAiTitle(r) {
  const title = r && typeof r.title === 'string' ? r.title.trim() : '';
  if (title) return title.slice(0, 120);
  const ocr = r && typeof r.ocrText === 'string' ? r.ocrText.trim() : '';
  if (!ocr) return '';
  return ocr.split(/\r?\n/).map(s => s.trim()).filter(Boolean)[0].slice(0, 60);
}

// 去手迹一次：成功返回 erasedFileID，失败返回 null（静默降级，仍用原图）。
// 失败原因打到控制台便于排查——常见：
//   feature_disabled  → eraseHandwriting 未设 ERASE_ENABLED=1（总开关）
//   返回 er 无 code    → 未设 ERASE_PROVIDER=baidu / 百度 key 缺失
//   quota_* / rate_*   → 每日额度或限速
//   catch 抛错         → 云函数未部署 / 网络
async function eraseOnce(C, fileID, wrongId) {
  try {
    const er = await C.call('eraseHandwriting', { fileID, wrongId });
    if (er && er.ok && er.erasedFileID) return er.erasedFileID;
    Log.warn('[试题提取] 去手写未生效 →', (er && (er.code || er.msg)) || er,
      '｜请检查 eraseHandwriting 环境变量：ERASE_ENABLED=1 / ERASE_PROVIDER=quark(或 baidu) / 对应 API Key / 已部署');
    return null;
  } catch (e) {
    Log.warn('[试题提取] 去手写调用失败（云函数未部署？）→', (e && (e.errMsg || e.message)) || e);
    return null;
  }
}

// ── AI 通道：百度去手迹 → DeepSeek 同模型两段式读图+讲题 ──
async function fillExtractViaAI(C, pairs, ctx) {
  const list = Array.isArray(pairs) ? pairs : [];

  // 同一张原图只去手迹一次：以 fileID 为 key 存 Promise<erasedFileID|null>，
  // 并发分片同时取同一 key 时会等同一个 Promise，不重复调接口。
  const erasePromises = {};

  const results = await pMap(list, AI_CONCURRENCY, async (p) => {
    if (!p || !p.fileID || !p.id) return { ok: false };
    try {
      // ── 1. 百度去手迹（eraseHandwriting 云函数）────────────────────
      // 失败静默降级：仍用原图送 DeepSeek，保证提取流程不中断。
      if (!(p.fileID in erasePromises)) {
        erasePromises[p.fileID] = eraseOnce(C, p.fileID, p.id);
      }
      const erasedFileID = await erasePromises[p.fileID];
      const analysisFileID = erasedFileID || p.fileID;

      // ── 2. DeepSeek 提取题目原文并解题 ───────────────────────────
      const payload = { fileID: analysisFileID, userGrade: (ctx && ctx.gradeStr) || '' };
      if (p.rect) payload.rect = p.rect;
      const r = await AISolve.analyze(C, payload);
      if (!r || !r.ok) return { ok: false };
      const patch = {};
      // 标题：用户已手动命名则尊重不覆盖；否则用 AI 摘要
      if (!p.manualTitle) {
        const title = pickAiTitle(r);
        if (title) patch.title = title;
      }
      // 题目原文（含 DeepSeek 标注的【图：…】图描述）——"把图也提取出来"的落点。
      // 即使手动命名了标题，题目内容(含图)仍照常提取留存。
      const ocrText = (r && typeof r.ocrText === 'string') ? r.ocrText.trim() : '';
      if (ocrText) patch.ocrText = ocrText;
      // ── 3. AI 讲题：aiAnalyzeWrong 同一次调用已返回答案/解析/步骤/计划/知识点，
      //    一并存下（与详情页「AI 讲题」写库口径一致，见 detail.js）。提取本就按题扣了
      //    AI 额度，存讲题不增加调用——把"已花的钱"用满，详情页打开即"干净图+完整讲题"。
      if (r.answer) patch.aiAnswer = r.answer;
      if (r.explain) { patch.aiExplain = r.explain; patch.aiHint = r.explain; }
      if (Array.isArray(r.steps) && r.steps.length) patch.aiSteps = r.steps;
      if (Array.isArray(r.plan) && r.plan.length) patch.aiPlan = r.plan;
      if (r.questionCount) patch.aiQuestionCount = r.questionCount;
      if (Array.isArray(r.knowledge) && r.knowledge.length) {
        patch.knowledge = r.knowledge;
        patch.tags = r.knowledge;
        patch.knowledgePoints = r.knowledge.slice(0, 5);
      }
      // 提取流程没有用户手设题型，AI 判定的 questionType 直接用（组卷分大题/保图判定都读它）
      if (r.questionType) patch.questionType = r.questionType;
      if (!Object.keys(patch).length) return { ok: false };
      try {
        const up = await C.call('updateWrong', { id: p.id, patch });
        return up && up.ok !== false ? { ok: true } : { ok: false };
      } catch (_) { return { ok: false }; }
    } catch (_) { return { ok: false }; }
  });
  const successCount = results.filter(r => r && r.ok).length;
  return { successCount, total: list.length };
}

// ── 夸克通道：图像去手写一调到位（serviceOption=scan / handwriting_remover）──
// 去手写后的「干净整页图」(含印刷题干+几何图，已抹手写)存为 erasedFileID；组卷
// pickOwnedImageFileID 取 erasedFileID 后按用户框选 rect 裁出「这道题」——无需再单独裁几何图。
// 同一张原图只调一次去手写接口（按 fileID 去重）；单图多 rect 共享同一张干净图，各自按 rect 裁。
// 注：本通道不做结构化 OCR（无 ocrText），标题沿用录入时的框选标注；讲题在详情页按图走 DeepSeek Vision。
// _ctx 暂未用（去手写不吃年级）；保留同签名便于将来透传。
async function fillExtractViaQuark(C, pairs, _ctx) {
  const list = Array.isArray(pairs) ? pairs : [];
  // 同一张原图只去手写一次：以 fileID 为 key 缓存 Promise<erasedFileID|null>。
  // 不传 wrongId（云函数那次只回写单个 wrongId；同图多题改由各自 updateWrong 写 erasedFileID）。
  const erasePromises = {};
  const results = await pMap(list, AI_CONCURRENCY, async (p) => {
    if (!p || !p.fileID || !p.id) return { ok: false };
    try {
      if (!(p.fileID in erasePromises)) {
        erasePromises[p.fileID] = eraseOnce(C, p.fileID);
      }
      const erasedFileID = await erasePromises[p.fileID];
      if (!erasedFileID) return { ok: false }; // eraseOnce 内部已 Log 失败原因
      // 干净整页图作组卷图（组卷取 erasedFileID 后按 rect 裁这道题：干净题干+图、无手写）
      const up = await C.call('updateWrong', { id: p.id, patch: { erasedFileID } });
      return up && up.ok !== false ? { ok: true } : { ok: false };
    } catch (_) { return { ok: false }; }
  });
  const successCount = results.filter(r => r && r.ok).length;
  return { successCount, total: list.length };
}

// dispatcher：preview.js 调这个；切通道改顶部 EXTRACT_CHANNEL。
async function fillExtractTitles(C, pairs, ctx) {
  if (EXTRACT_CHANNEL === 'quark') return fillExtractViaQuark(C, pairs, ctx);
  return fillExtractViaAI(C, pairs, ctx);
}

module.exports = {
  saveMultiPages, saveSingleRects, saveCroppedRects, ensureDefaultBook, routeAfterSave,
  fillExtractTitles, fillExtractViaQuark, fillExtractViaAI,
};
