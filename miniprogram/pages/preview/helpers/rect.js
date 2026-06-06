// pages/preview/helpers/rect.js
// preview 页纯函数 + 常量集中地。无 wx / Page this 依赖，可独立单测。
// 4.2 fallback 拆分：preview.js 主体仍是单文件 Page，behaviors 拆分推迟到 v0.5。

// 最小有效框边长（小于此值视为误触）
const MIN_RECT_SIDE = 24;

// 裁剪输出限制：单边不超过此像素，防止大图导致 canvas 内存崩溃
const CROP_MAX_OUTPUT = 2000;

// 裁剪导出 jpg 质量
const CROP_JPG_QUALITY = 0.92;

// 在 canvas 上手指起止两点 → 标准化矩形 (x,y,w,h)，原点为左上
function rectFromPoints(startX, startY, endX, endY) {
  return {
    x: Math.min(startX, endX),
    y: Math.min(startY, endY),
    w: Math.abs(endX - startX),
    h: Math.abs(endY - startY)
  };
}

// 判断矩形是否过小（用户误触）
function isTooSmall(rect, minSide) {
  if (!rect) return true;
  const m = (typeof minSide === 'number') ? minSide : MIN_RECT_SIDE;
  return rect.w < m || rect.h < m;
}

// canvas 矩形 → 原图坐标矩形，做边界保护
function cropRectToImageSpace(crop, canvasW, canvasH, imgW, imgH) {
  if (!crop || !canvasW || !canvasH || !imgW || !imgH) return null;
  const scaleX = imgW / canvasW;
  const scaleY = imgH / canvasH;
  const sx = Math.max(0, crop.x * scaleX);
  const sy = Math.max(0, crop.y * scaleY);
  const sw = Math.min(imgW - sx, crop.w * scaleX);
  const sh = Math.min(imgH - sy, crop.h * scaleY);
  if (!sw || !sh || sw <= 0 || sh <= 0) return null;
  return { sx, sy, sw, sh };
}

// 计算裁剪输出尺寸（按 maxOutput 等比缩放）
function computeOutputSize(sw, sh, maxOutput) {
  const cap = maxOutput || CROP_MAX_OUTPUT;
  const scale = Math.min(1, cap / Math.max(sw, sh));
  return {
    destW: Math.round(sw * scale),
    destH: Math.round(sh * scale),
    scale
  };
}

// 笔触 points [[x,y]...] → SVG path d
function strokeD(stroke) {
  if (!stroke || !stroke.points || !stroke.points.length) return '';
  return stroke.points.map((p, i) => (i ? 'L' : 'M') + p[0] + ' ' + p[1]).join(' ');
}

// 多页编辑状态快照 · 读取。从 preview Page.data 萤量出跨页需要保留的字段。
function snapshotPageState(data) {
  return {
    imgSrc: data.imgSrc,
    originalSrc: data.originalSrc,
    mode: data.mode,
    rotation: data.rotation,
    firstCropDone: data.firstCropDone,
    rects: data.rects,
    pendingRect: data.pendingRect,
    pendingIsFull: data.pendingIsFull,
    labelText: data.labelText,
    annotations: data.annotations,
    crop: data.crop,
    erasedSrc: data.erasedSrc
  };
}

// 从快照复原页面状态。兼容老格式（早期只存 rects 数组的情况）。
function restorePageState(saved, fallbackImg) {
  const s = saved || {};
  const savedRects = Array.isArray(s) ? s : (s.rects || []);
  const imgSrc = (typeof s.imgSrc === 'string' && s.imgSrc) || fallbackImg;
  const originalSrc = (typeof s.originalSrc === 'string' && s.originalSrc) || imgSrc;
  return {
    imgSrc,
    originalSrc,
    mode: s.mode || 'crop',
    rotation: Number(s.rotation) || 0,
    firstCropDone: !!s.firstCropDone,
    rects: savedRects,
    pendingRect: s.pendingRect || null,
    pendingIsFull: !!s.pendingIsFull,
    labelText: typeof s.labelText === 'string' ? s.labelText : '',
    annotations: s.annotations || [],
    crop: s.crop || null,
    erasedSrc: s.erasedSrc || ''
  };
}

module.exports = {
  MIN_RECT_SIDE,
  CROP_MAX_OUTPUT,
  CROP_JPG_QUALITY,
  rectFromPoints,
  isTooSmall,
  cropRectToImageSpace,
  computeOutputSize,
  strokeD,
  snapshotPageState,
  restorePageState
};
