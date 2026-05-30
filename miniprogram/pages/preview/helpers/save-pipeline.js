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

/**
 * 多图保存：fids 并行上传 → addWrong 串行入库
 * @param {object} C   - utils/cloud.js
 * @param {string[]} pages - 本地图片路径数组
 * @param {object} ctx - { bookId, subject, gradeStr, gradeMeta, sharedLabel }
 * @returns {Promise<{ids:string[], firstFileID:string}>}
 */
async function saveMultiPages(C, pages, ctx) {
  const { bookId, subject, gradeStr, gradeMeta, sharedLabel } = ctx;
  const ids = [];
  const pairs = [];
  const fids = await Promise.all(pages.map(p => C.uploadImage(p, 'wrong')));
  const firstFileID = fids[0] || '';
  for (let i = 0; i < fids.length; i++) {
    const rsp = await C.call('addWrong', {
      bookId,
      subject,
      grade: gradeStr,
      gradeBase: gradeMeta.gradeBase,
      term: gradeMeta.term,
      imageFileID: fids[i],
      title: GT.pagedTitle(sharedLabel, i, pages.length),
      source: '跨页',
      rect: { x: 0, y: 0, w: 0, h: 0 }
    });
    if (rsp && rsp.id) { ids.push(rsp.id); pairs.push({ id: rsp.id, fileID: fids[i] }); }
  }
  // ★ 学习激励：录入成功即触发「初次录入」徽章（recordFirstWrong 幂等，仅首次写入）
  if (ids.length) { try { Streak.recordFirstWrong(); } catch (_) {} }
  return { ids, firstFileID, pairs };
}

/**
 * 单图多 rect 保存：先上传 1 次，再对每个 rect 调 addWrong
 * @returns {Promise<{ids:string[], firstFileID:string}>}
 */
async function saveSingleRects(C, imgSrc, rects, ctx) {
  const { bookId, subject, gradeStr, gradeMeta } = ctx;
  const ids = [];
  const pairs = [];
  const fileID = await C.uploadImage(imgSrc, 'wrong');
  for (const r of rects) {
    const rsp = await C.call('addWrong', {
      bookId,
      subject,
      grade: gradeStr,
      gradeBase: gradeMeta.gradeBase,
      term: gradeMeta.term,
      imageFileID: fileID,
      title: r.label || '',
      source: '框选',
      rect: r
    });
    if (rsp && rsp.id) { ids.push(rsp.id); pairs.push({ id: rsp.id, fileID }); }
  }
  if (ids.length) { try { Streak.recordFirstWrong(); } catch (_) {} }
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
    wx.redirectTo({ url: '/pages/success/success' + q });
  }
}

/**
 * 提取流：入库后调 aiAnalyzeWrong + writeBack 到 wrongs。
 * - 并发度 2（贴 aiAnalyzeWrong 服务端 RL 2s/2 次设计），快 2x
 * - AI 后调 updateWrong 写回 aiAnswer/ocrText 等
 * - 单条 AI 或 writeBack 任一失败都不计 successCount
 */
const { pMap } = require('../../../utils/p-map.js');
const AI_CONCURRENCY = 2;

async function runExtractAi(C, pairs, ctx) {
  const list = Array.isArray(pairs) ? pairs : [];
  const results = await pMap(list, AI_CONCURRENCY, async (p) => {
    if (!p || !p.fileID || !p.id) return { ok: false };
    try {
      const r = await C.call('aiAnalyzeWrong', { fileID: p.fileID, userGrade: (ctx && ctx.gradeStr) || '' });
      if (!r || !r.ok) return { ok: false };
      const patch = {
        aiAnswer: r.answer || '',
        aiExplain: r.explain || '',
        aiSteps: Array.isArray(r.steps) ? r.steps : [],
        aiPlan: Array.isArray(r.plan) ? r.plan : [],
        knowledge: Array.isArray(r.knowledge) ? r.knowledge : [],
        ocrText: r.ocrText || '',
        aiHint: r.explain || '',
        tags: Array.isArray(r.knowledge) ? r.knowledge : []
      };
      if (r.title) patch.title = r.title;
      if (r.questionType) patch.questionType = r.questionType;
      try {
        const up = await C.call('updateWrong', { id: p.id, patch });
        return up && up.ok !== false ? { ok: true } : { ok: false };
      } catch (_) { return { ok: false }; }
    } catch (_) { return { ok: false }; }
  });
  const successCount = results.filter(r => r && r.ok).length;
  return { successCount, total: list.length };
}

module.exports = { saveMultiPages, saveSingleRects, ensureDefaultBook, routeAfterSave, runExtractAi };
