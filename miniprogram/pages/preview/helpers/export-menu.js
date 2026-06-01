// pages/preview/helpers/export-menu.js · P3-3 拆分
// 「导出菜单」业务流：PDF 引导 / 保存相册 / 框选 / 打印
//
// 这些函数纯函数 + wx API，调用方仅传入 page 上下文（imgSrc / setData）

const PR = require('./print-render.js');

function pdfGuide(setData) {
  setData({ showExportSheet: false });
  wx.showModal({
    title: '生成 PDF',
    content: '前往「组卷」选错题后，可一键生成 PDF 并分享',
    confirmText: '去组卷',
    cancelText: '取消',
    success: (r) => { if (r.confirm) wx.switchTab({ url: '/pages/home/home' }); }
  });
}

function saveToAlbum(setData, imgSrc) {
  setData({ showExportSheet: false });
  if (!imgSrc) { wx.showToast({ title: '没有图片', icon: 'none' }); return; }
  // 立刻给反馈，避免大图保存时那段空白让人觉得卡
  wx.showLoading({ title: '保存中...', mask: true });
  wx.saveImageToPhotosAlbum({
    filePath: imgSrc,
    success: () => { wx.hideLoading(); wx.showToast({ title: '已保存到相册' }); },
    fail: (e) => {
      wx.hideLoading();
      const info = PR.albumSaveErrToText(e && e.errMsg);
      if (info.kind === 'auth') {
        wx.showModal({ title: '需要权限', content: info.text, showCancel: false });
      } else {
        wx.showToast({ title: info.text, icon: 'none' });
      }
    }
  });
}

function startCollect(setData) {
  setData({ showExportSheet: false, mode: 'select' });
  wx.showToast({ title: '请在图上拖框选错题', icon: 'none' });
}

function printGuide(setData) {
  setData({ showExportSheet: false });
  wx.showModal({ title: '打印', content: '请先保存到相册, 用手机连打印机打印', showCancel: false });
}

module.exports = { pdfGuide, saveToAlbum, startCollect, printGuide };
