// utils/watermark.js · 给本地图片加 "@布抄 · AI 讲题" 水印再返回新临时路径
// 用法：
//   const out = await addWatermark(imgSrc, { text: '@布抄' });
//   wx.saveImageToPhotosAlbum({ filePath: out });
// 失败时返回原图（永远不阻断主流程）

function addWatermark(src, opts = {}) {
  return new Promise(resolve => {
    if (!src) return resolve(src);
    const canvasId = opts.canvasId || '__wm_canvas';
    try {
      wx.getImageInfo({
        src,
        success: (info) => {
          try {
            const W = info.width, H = info.height;
            const ctx = wx.createCanvasContext(canvasId);
            ctx.drawImage(info.path, 0, 0, W, H);
            // 右下半透明黑底白字
            const txt = opts.text || '@布抄 · 拍照→AI 讲题';
            const fontPx = Math.max(14, Math.floor(W / 36));
            ctx.setFontSize(fontPx);
            const pad = fontPx * 0.6;
            // 估算文本宽度（小程序 ctx 不直接给 measureText 同步，按字宽 × 字数）
            const tw = txt.length * fontPx * 0.9 + pad * 2;
            const th = fontPx + pad;
            ctx.setFillStyle('rgba(0,0,0,0.45)');
            ctx.fillRect(W - tw - pad, H - th - pad, tw, th);
            ctx.setFillStyle('#ffffff');
            ctx.setTextBaseline('top');
            ctx.fillText(txt, W - tw, H - th - pad + pad * 0.4);
            ctx.draw(false, () => {
              wx.canvasToTempFilePath({
                canvasId,
                width: W, height: H,
                destWidth: W, destHeight: H,
                fileType: 'jpg',
                quality: 0.92,
                success: r => resolve(r.tempFilePath || src),
                fail: () => resolve(src)
              });
            });
          } catch (e) {
            console.warn('watermark draw failed', e);
            resolve(src);
          }
        },
        fail: () => resolve(src)
      });
    } catch (e) { resolve(src); }
  });
}

module.exports = { addWatermark };
