// pages/preview/helpers/flow.js · P3-3 拆分
// 把"旋转/确认对话框"等非纯算法、但有清晰输入输出的流抽出来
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

module.exports = { confirm, rotate90 };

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

// 2026-09 死代码清理：editMultiPagesSequential（逐页弹 wx.editImage 串行裁剪）零调用方。
// 多页拍摄已改为「默认跳过裁剪、需要时在页内点『裁剪』单独裁某页」
// （preview.js 的 useMultiSkipCrop 分支），不再进页就逐页弹系统编辑器。
module.exports.fetchPickerDefaults = fetchPickerDefaults;
