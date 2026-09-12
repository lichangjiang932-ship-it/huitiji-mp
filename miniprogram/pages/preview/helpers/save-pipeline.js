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

// ── 入库公共路径 ─────────────────────────────────────────────────────────
// 背景（2026-09 修复）：此前三条保存路径都是 `if (rsp && rsp.id) ids.push(...)`——
// addWrong 失败（限流 / 总数超限 / 弱网 / 本子删除中）被**静默跳过**，调用方又只校验
// 「一道都没成」，于是「框 5 道只入库 3 道」会当成保存成功，用户与开发者都看不到。
// 现在统一走这里：成功进 ids，失败进 failures，由调用方汇总后显式告知用户。
async function addOneWrong(C, payload, bulk) {
  try {
    const rsp = await C.call('addWrong', payload);
    if (rsp && rsp.id) {
      bulk.ids.push(rsp.id);
      // pairs 里带上 rect：单图多框选路径后续的「AI 提标题/讲解」要用它把请求裁到这道题
      bulk.pairs.push({ id: rsp.id, fileID: payload.imageFileID, manualTitle: payload.title, rect: payload.rect });
      return true;
    }
    bulk.failures.push({ code: (rsp && rsp.code) || 'unknown', msg: (rsp && rsp.msg) || '' });
    return false;
  } catch (e) {
    bulk.failures.push({ code: (e && e.code) || 'network', msg: (e && e.message) || '' });
    return false;
  }
}

function recordBulk(bulk, subject, tag) {
  if (bulk.ids.length) {
    try { Streak.recordFirstWrong(); Streak.recordSubject(subject); } catch (e) { Log.warn(`[save-pipeline] ${tag} 学习激励失败`, e); }
  }
}

/**
 * 多图保存：fids 并行上传 → addWrong 串行入库
 * @param {object} C   - utils/cloud.js
 * @param {string[]} pages - 本地图片路径数组
 * @param {object} ctx - { bookId, subject, gradeStr, gradeMeta, sharedLabel }
 * @returns {Promise<{ids:string[], firstFileID:string, pairs:object[], expected:number, failures:object[]}>}
 */
async function saveMultiPages(C, pages, ctx) {
  const { bookId, subject, gradeStr, gradeMeta, sharedLabel, school, sourceType, examType, year, onStage } = ctx;
  const bulk = { ids: [], pairs: [], failures: [] };
  if (onStage) onStage(2); // 上传云端
  const fids = await Promise.all(pages.map(p => C.uploadImage(p, 'wrong')));
  const firstFileID = fids[0] || '';
  if (onStage) onStage(3); // 识别入库
  for (let i = 0; i < fids.length; i++) {
    const title = GT.pagedTitle(sharedLabel, i, pages.length);
    await addOneWrong(C, {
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
    }, bulk);
  }
  recordBulk(bulk, subject, 'saveMultiPages');
  return { ids: bulk.ids, firstFileID, pairs: bulk.pairs, expected: pages.length, failures: bulk.failures };
}

/**
 * 单图多 rect 保存：先上传 1 次，再对每个 rect 调 addWrong
 * @returns {Promise<{ids:string[], firstFileID:string, pairs:object[], expected:number, failures:object[]}>}
 */
async function saveSingleRects(C, imgSrc, rects, ctx) {
  const { bookId, subject, gradeStr, gradeMeta, canvasW, canvasH, school, sourceType, examType, year, onStage } = ctx;
  const bulk = { ids: [], pairs: [], failures: [] };
  if (onStage) onStage(2); // 上传云端
  const fileID = await C.uploadImage(imgSrc, 'wrong');
  if (onStage) onStage(3); // 识别入库
  for (const r of rects) {
    const title = r.label || '';
    const rect = withRectCropMeta(r, canvasW, canvasH);
    await addOneWrong(C, {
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
    }, bulk);
  }
  recordBulk(bulk, subject, 'saveSingleRects');
  return { ids: bulk.ids, firstFileID: fileID, pairs: bulk.pairs, expected: rects.length, failures: bulk.failures };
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
  const bulk = { ids: [], pairs: [], failures: [] };
  let firstFileID = '';
  let stagedSave = false;
  let expected = 0;
  if (onStage) onStage(2); // 上传云端
  for (const c of (crops || [])) {
    if (!c || !c.tempFilePath) continue;
    expected++;
    const fileID = await C.uploadImage(c.tempFilePath, 'wrong');
    if (!firstFileID) firstFileID = fileID;
    if (onStage && !stagedSave) { onStage(3); stagedSave = true; } // 首张上传完 → 识别入库
    const title = c.label || '';
    await addOneWrong(C, {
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
    }, bulk);
  }
  recordBulk(bulk, subject, 'saveCroppedRects');
  return { ids: bulk.ids, firstFileID, pairs: bulk.pairs, expected, failures: bulk.failures };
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

// 2026-09 死代码清理：原先这里还有一整套「试题提取」通道（通道选择常量 / AI 取标题 /
// 去手迹封装 / 两条 fill* 通道 / dispatcher，约 130 行）——preview.js 自 2026-06 起已改为
// 「只拍照 + 保存图片」，不再自动去手写 / AI 识别（见 preview.js onPicked 的注释），
// 这套通道**零调用方**；且它会绕过本次新增的「部分失败显式告知」逻辑
// （把失败静默吞成 {ok:false}）。要恢复该能力请重写，不要复活旧码。
module.exports = {
  saveMultiPages, saveSingleRects, saveCroppedRects, ensureDefaultBook, routeAfterSave,
};
