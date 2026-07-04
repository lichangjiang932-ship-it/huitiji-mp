// utils/image-orient.js
// 上传前把照片的 EXIF Orientation 烘焙进像素（转正），解决「竖拍的题上传后横躺」问题。
//
// 背景：很多手机相机把竖拍照片的像素按横向存，另用 EXIF「Orientation」标签标注「显示时要转」。
// 微信 <image> 组件在部分路径不应用这个标签 → 渲染的是横躺的原始像素。这里在上传前用
// wx.getImageInfo 读方向，非正立就用离屏 canvas 真旋转像素，云端存正立图，之后到处显示都对。
//
// 设计：
//   - 快路径：orientation==='up' 或读不到 → 原样返回，绝大多数已正立图零开销（只多一次 getImageInfo）。
//   - fail-open：任一步失败都返回原 tempFilePath，绝不因方向纠正阻断上传（纠正是增强、不是必需）。
//   - 限最长边（与 print-render.rotateImage90 同口径），防大图 canvas 爆内存。
//
// canvas 管线（getImageInfo → createOffscreenCanvas → drawImage → canvasToTempFilePath）
// 照搬 pages/preview/helpers/print-render.js 的 rotateImage90，已在本项目验证可用、无需 page 上下文。

const MAX_SIDE = 2400;
const JPG_QUALITY = 0.92;

// EXIF orientation → canvas 变换。
// getImageInfo 的 width/height 是「未旋转的原始像素」尺寸；下表 swap=true 表示显示尺寸宽高互换（±90°）。
// transform(ctx, w, h)：w/h 为【输出画布】尺寸；把原图画成正立。
const TRANSFORMS = {
  up: null, // 正立，快路径不会走到这里
  'up-mirrored': { swap: false, apply: (ctx, w) => { ctx.translate(w, 0); ctx.scale(-1, 1); } },
  down: { swap: false, apply: (ctx, w, h) => { ctx.translate(w, h); ctx.rotate(Math.PI); } },
  'down-mirrored': { swap: false, apply: (ctx, w, h) => { ctx.translate(0, h); ctx.scale(1, -1); } },
  // 顺时针 90°（竖拍最常见的一种）
  right: { swap: true, apply: (ctx, w) => { ctx.translate(w, 0); ctx.rotate(Math.PI / 2); } },
  'right-mirrored': { swap: true, apply: (ctx) => { ctx.rotate(Math.PI / 2); ctx.scale(1, -1); } },
  // 逆时针 90°
  left: { swap: true, apply: (ctx, w, h) => { ctx.translate(0, h); ctx.rotate(-Math.PI / 2); } },
  'left-mirrored': { swap: true, apply: (ctx) => { ctx.rotate(-Math.PI / 2); ctx.scale(-1, 1); } },
};

function getInfo(src) {
  return new Promise((resolve) => {
    try {
      wx.getImageInfo({
        src,
        success: (info) => resolve(info || null),
        fail: () => resolve(null),
      });
    } catch (_) { resolve(null); }
  });
}

// 按变换把原图旋正，输出新临时文件路径。失败 reject，由上层 fail-open 兜底。
function bake(src, info, t) {
  return new Promise((resolve, reject) => {
    try {
      const W = info.width, H = info.height;
      if (!(W > 0 && H > 0)) return reject(new Error('bad_size'));
      const scale = Math.min(1, MAX_SIDE / Math.max(W, H));
      const dW = Math.round(W * scale);   // 缩放后的「原图」绘制尺寸
      const dH = Math.round(H * scale);
      // 输出画布尺寸：±90° 时宽高互换
      const canvasW = t.swap ? dH : dW;
      const canvasH = t.swap ? dW : dH;
      const canvas = wx.createOffscreenCanvas({ type: '2d', width: canvasW, height: canvasH });
      const ctx = canvas.getContext('2d');
      const img = canvas.createImage();
      img.onload = () => {
        try {
          t.apply(ctx, canvasW, canvasH);
          // 变换后坐标系已对齐，按缩放后的原图尺寸绘制
          ctx.drawImage(img, 0, 0, dW, dH);
          wx.canvasToTempFilePath({
            canvas, x: 0, y: 0, width: canvasW, height: canvasH,
            destWidth: canvasW, destHeight: canvasH, fileType: 'jpg', quality: JPG_QUALITY,
            success: (r) => resolve((r && r.tempFilePath) || src),
            fail: reject,
          });
        } catch (e) { reject(e); }
      };
      img.onerror = () => reject(new Error('img_load_fail'));
      img.src = src;
    } catch (e) { reject(e); }
  });
}

/**
 * 把 tempFilePath 的 EXIF 方向烘焙进像素，返回正立图的临时路径。
 * 已正立 / 读不到方向 / 任何失败 → 原样返回入参（fail-open，绝不阻断上传）。
 * @param {string} tempFilePath
 * @returns {Promise<string>}
 */
async function normalizeOrientation(tempFilePath) {
  if (!tempFilePath) return tempFilePath;
  const info = await getInfo(tempFilePath);
  const orient = info && info.orientation;
  // 快路径：正立、拿不到方向、或未知取向 → 不动
  if (!info || !orient || orient === 'up') return tempFilePath;
  const t = TRANSFORMS[orient];
  if (!t) return tempFilePath;
  try {
    return await bake(tempFilePath, info, t);
  } catch (_) {
    return tempFilePath; // fail-open
  }
}

module.exports = { normalizeOrientation, MAX_SIDE, JPG_QUALITY };
