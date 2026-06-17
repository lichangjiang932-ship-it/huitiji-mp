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
  const { bookId, subject, gradeStr, gradeMeta, sharedLabel, school, sourceType, examType, year } = ctx;
  const ids = [];
  const pairs = [];
  const fids = await Promise.all(pages.map(p => C.uploadImage(p, 'wrong')));
  const firstFileID = fids[0] || '';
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
  if (ids.length) { try { Streak.recordFirstWrong(); Streak.recordSubject(subject); } catch (_) {} }
  return { ids, firstFileID, pairs };
}

/**
 * 单图多 rect 保存：先上传 1 次，再对每个 rect 调 addWrong
 * @returns {Promise<{ids:string[], firstFileID:string}>}
 */
async function saveSingleRects(C, imgSrc, rects, ctx) {
  const { bookId, subject, gradeStr, gradeMeta, canvasW, canvasH, school, sourceType, examType, year } = ctx;
  const ids = [];
  const pairs = [];
  const fileID = await C.uploadImage(imgSrc, 'wrong');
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
  if (ids.length) { try { Streak.recordFirstWrong(); Streak.recordSubject(subject); } catch (_) {} }
  return { ids, firstFileID: fileID, pairs };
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
    wx.redirectTo({
      url: `/pages/book/book?id=${bookId}&name=${encodeURIComponent(bookName)}&subject=${encodeURIComponent(subject)}`
    });
  } else {
    const q = `?count=${rectCount}&bookId=all&subject=${encodeURIComponent(subject)}&grade=${encodeURIComponent(gradeStr)}`;
    wx.redirectTo({ url: '/packageHelp/success/success' + q });
  }
}

/**
 * 试题提取：复用错题收集主流程，入库后补「标题 + 题目原文(ocrText)」。
 * ocrText 由多模态模型(MiMo)生成，已就地把题中图形/图象/图表/表格用【图：描述】标注——
 * 这就是"提取时把图也提取出来"：图被读成文字描述随题留存（detail「题目原文」卡展示）。
 * 仍不写答案/解析/plan，避免把"提取题目"变成"AI 讲题"（那是 detail 页另点 AI 讲题）。
 */
const { pMap } = require('../../../utils/p-map.js');
const AI_CONCURRENCY = 2;

function pickAiTitle(r) {
  const title = r && typeof r.title === 'string' ? r.title.trim() : '';
  if (title) return title.slice(0, 120);
  const ocr = r && typeof r.ocrText === 'string' ? r.ocrText.trim() : '';
  if (!ocr) return '';
  return ocr.split(/\r?\n/).map(s => s.trim()).filter(Boolean)[0].slice(0, 60);
}

async function fillExtractTitles(C, pairs, ctx) {
  const list = Array.isArray(pairs) ? pairs : [];
  const results = await pMap(list, AI_CONCURRENCY, async (p) => {
    if (!p || !p.fileID || !p.id) return { ok: false };
    try {
      const payload = { fileID: p.fileID, userGrade: (ctx && ctx.gradeStr) || '' };
      if (p.rect) payload.rect = p.rect;
      const r = await C.call('aiAnalyzeWrong', payload);
      if (!r || !r.ok) return { ok: false };
      const patch = {};
      // 标题：用户已手动命名则尊重不覆盖；否则用 AI 摘要
      if (!p.manualTitle) {
        const title = pickAiTitle(r);
        if (title) patch.title = title;
      }
      // 题目原文（含 MiMo 标注的【图：…】图描述）——"把图也提取出来"的落点。
      // 即使手动命名了标题，题目内容(含图)仍照常提取留存。
      const ocrText = (r && typeof r.ocrText === 'string') ? r.ocrText.trim() : '';
      if (ocrText) patch.ocrText = ocrText;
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

module.exports = { saveMultiPages, saveSingleRects, ensureDefaultBook, routeAfterSave, fillExtractTitles };
