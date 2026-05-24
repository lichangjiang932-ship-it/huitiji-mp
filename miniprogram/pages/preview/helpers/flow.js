// pages/preview/helpers/flow.js · P3-3 拆分
// 把"旋转/打印版/确认对话框"等非纯算法、但有清晰输入输出的流抽出来
//
// 这些函数都不操作 setData，调用方负责更新页面状态。

const PR = require('./print-render.js');

/**
 * 通用确认对话框 → Promise<boolean>
 */
function confirm({ title, content, confirmText, cancelText }) {
  return new Promise(resolve => {
    wx.showModal({
      title, content, confirmText, cancelText,
      success: r => resolve(!!r.confirm),
      fail: () => resolve(false)
    });
  });
}

/**
 * 旋转 90°：包成 Promise<{tempFilePath}>
 */
function rotate90(src) {
  return PR.rotateImage90(src);
}

/**
 * 「打印版」流：先尝试云端 eraseHandwriting，失败回退本地灰度增强
 * @param {object} C     - utils/cloud.js
 * @param {string} originalSrc
 * @returns {Promise<{src:string, fromBackend:boolean}>}
 */
async function buildPrintVersion(C, originalSrc) {
  if (!originalSrc) throw new Error('no_original');
  // 1. 后端 eraseHandwriting
  try {
    const fileID = await C.uploadImage(originalSrc, 'erase');
    const r = await C.call('eraseHandwriting', { fileID });
    if (r && r.ok && (r.erasedURL || r.tempURL)) {
      return { src: r.erasedURL || r.tempURL, fromBackend: true };
    }
    // pending / 失败 → 落到本地回退
  } catch (e) {
    // 云函数不存在 / 超时 → 静默回退
  }
  // 2. 本地 Canvas 灰度+对比度增强
  const localSrc = await PR.renderPrintVersion(originalSrc);
  return { src: localSrc, fromBackend: false };
}

module.exports = { confirm, rotate90, buildPrintVersion };

// === P3-3 第二批拆分 ===

/**
 * 按 bookId 拉取 picker 默认值（subject/grade/term）—— 仅数据，不动 setData
 */
async function fetchPickerDefaults(C, GT, G, { bookId, gradeStem }) {
  let subject = '', grade = '', term = '';
  if (bookId && bookId !== 'all') {
    try {
      await C.ready();
      const r = await C.db().collection('books').doc(bookId).get();
      const b = r && r.data;
      if (b) {
        subject = b.subject || '';
        // book.grade 是已规范化的 “七年级上”；picker 需要拆回 stem + term
        grade = b.gradeBase || gradeStem(b.grade || '');
        term = b.term || '';
      }
    } catch (e) { /* 静默 */ }
  }
  if (!grade) {
    const g = G.getGrade();
    const parsed = GT.parseGradeFreeText(g);
    grade = parsed.grade;
    term = parsed.term;
  }
  return { subject, grade, term };
}

/**
 * 对多张图串行调 wx.editImage，某张取消/失败不影响其他
 */
async function editMultiPagesSequential(pages) {
  const edited = [];
  for (let i = 0; i < pages.length; i++) {
    wx.showToast({ title: `第 ${i + 1}/${pages.length} 张`, icon: 'none', duration: 600 });
    await new Promise(r => setTimeout(r, 650));
    try {
      const res = await new Promise((resolve, reject) => {
        wx.editImage({ src: pages[i], success: resolve, fail: reject });
      });
      edited.push((res && res.tempFilePath) || pages[i]);
    } catch (e) {
      edited.push(pages[i]);
    }
  }
  return edited;
}

module.exports.fetchPickerDefaults = fetchPickerDefaults;
module.exports.editMultiPagesSequential = editMultiPagesSequential;
