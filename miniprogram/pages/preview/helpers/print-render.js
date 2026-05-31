// pages/preview/helpers/print-render.js
// Canvas 相关渲染助手：旋转 + 相册保存错误归一化。
// （原本还有「打印版」灰度+对比度增强 renderPrintVersion，已随 printMode UI 一并下线。）

// 相册保存失败的错误信息归一化（auth deny / cancel / 其他）
function albumSaveErrToText(errMsg) {
  const msg = String(errMsg || '');
  if (msg.includes('auth deny') || msg.includes('authorize')) return { kind: 'auth', text: '请允许保存到相册' };
  if (msg.includes('cancel')) return { kind: 'cancel', text: '已取消' };
  return { kind: 'fail', text: '保存失败' };
}

// 顺时针 90° 旋转图片到临时文件。超过 maxSide 会等比缩放。
const ROTATE_MAX_SIDE = 2400;
const ROTATE_JPG_QUALITY = 0.92;
function rotateImage90(src) {
  return new Promise((resolve, reject) => {
    wx.getImageInfo({
      src,
      success: (info) => {
        const W = info.width;
        const H = info.height;
        const scale = Math.min(1, ROTATE_MAX_SIDE / Math.max(W, H));
        const sW = Math.round(W * scale);
        const sH = Math.round(H * scale);
        const canvasW = sH;
        const canvasH = sW;
        try {
          const canvas = wx.createOffscreenCanvas({ type: '2d', width: canvasW, height: canvasH });
          const ctx = canvas.getContext('2d');
          const img = canvas.createImage();
          img.onload = () => {
            ctx.translate(canvasW, 0);
            ctx.rotate(Math.PI / 2);
            ctx.drawImage(img, 0, 0, sW, sH);
            wx.canvasToTempFilePath({
              canvas, x: 0, y: 0, width: canvasW, height: canvasH,
              destWidth: canvasW, destHeight: canvasH, fileType: 'jpg', quality: ROTATE_JPG_QUALITY,
              success: (r) => resolve({ tempFilePath: r.tempFilePath }),
              fail: reject
            });
          };
          img.onerror = reject;
          img.src = src;
        } catch (e) { reject(e); }
      },
      fail: reject
    });
  });
}

module.exports = { rotateImage90, albumSaveErrToText };
