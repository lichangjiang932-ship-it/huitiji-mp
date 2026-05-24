// pages/preview/helpers/print-render.js
// 本地 Canvas 灰度+对比度增强 → 扫描件观感「打印版」。
// 4.2 fallback：preview.js 抽离纯渲染逻辑（不依赖 this，纯 wx API + canvas 数学）。

const MAX_WIDTH = 1600;
const CONTRAST = 1.5;
const BRIGHTNESS = -20;
const JPG_QUALITY = 0.9;

function renderPrintVersion(src) {
  return new Promise((resolve, reject) => {
    wx.getImageInfo({
      src,
      success: (info) => {
        const W = Math.min(info.width, MAX_WIDTH);
        const H = Math.round(info.height * W / info.width);
        try {
          const canvas = wx.createOffscreenCanvas({ type: '2d', width: W, height: H });
          const ctx = canvas.getContext('2d');
          const img = canvas.createImage();
          img.onload = () => {
            ctx.drawImage(img, 0, 0, W, H);
            const imgData = ctx.getImageData(0, 0, W, H);
            const d = imgData.data;
            for (let i = 0; i < d.length; i += 4) {
              const g = 0.299 * d[i] + 0.587 * d[i+1] + 0.114 * d[i+2];
              let v = (g - 128) * CONTRAST + 128 + BRIGHTNESS;
              v = v < 0 ? 0 : v > 255 ? 255 : v;
              d[i] = d[i+1] = d[i+2] = v;
            }
            ctx.putImageData(imgData, 0, 0);
            wx.canvasToTempFilePath({
              canvas, x: 0, y: 0, width: W, height: H,
              destWidth: W, destHeight: H, fileType: 'jpg', quality: JPG_QUALITY,
              success: (r) => resolve(r.tempFilePath),
              fail: reject
            });
          };
          img.onerror = reject;
          img.src = src;
        } catch (e) {
          reject(e);
        }
      },
      fail: reject
    });
  });
}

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

module.exports = { renderPrintVersion, rotateImage90, albumSaveErrToText, MAX_WIDTH };
