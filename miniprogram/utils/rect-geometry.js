// HIT_SLOP 决定手指触到角把手 / 边把手附近多远算"抓中",越大越好操作。
// 16px 太精细(单手拇指难以瞄准),改成 32px → 命中区 64×64 px,接近指肚面积。
const DEFAULT_HIT_SLOP = 32;
const DEFAULT_MIN_SIZE = 48;

function clamp(value, min, max) {
  return Math.max(min, Math.min(max, value));
}

function pointInRadius(x, y, px, py, radius) {
  return Math.abs(x - px) <= radius && Math.abs(y - py) <= radius;
}

function hitCropHandle(crop, x, y, hitSlop = DEFAULT_HIT_SLOP) {
  if (!crop) return '';

  const left = crop.x;
  const top = crop.y;
  const right = crop.x + crop.w;
  const bottom = crop.y + crop.h;
  const midX = crop.x + crop.w / 2;
  const midY = crop.y + crop.h / 2;

  const handles = [
    ['tl', left, top],
    ['tm', midX, top],
    ['tr', right, top],
    ['ml', left, midY],
    ['mr', right, midY],
    ['bl', left, bottom],
    ['bm', midX, bottom],
    ['br', right, bottom]
  ];

  for (const [name, hx, hy] of handles) {
    if (pointInRadius(x, y, hx, hy, hitSlop)) return name;
  }

  if (x >= left && x <= right && y >= top && y <= bottom) return 'move';
  return '';
}

function updateCropFromGesture(startCrop, gesture, dx, dy, bounds, minSize = DEFAULT_MIN_SIZE) {
  if (!startCrop || !gesture) return startCrop;

  let left = startCrop.x;
  let top = startCrop.y;
  let right = startCrop.x + startCrop.w;
  let bottom = startCrop.y + startCrop.h;

  if (gesture === 'move') {
    const nextX = clamp(startCrop.x + dx, 0, bounds.w - startCrop.w);
    const nextY = clamp(startCrop.y + dy, 0, bounds.h - startCrop.h);
    return { x: nextX, y: nextY, w: startCrop.w, h: startCrop.h };
  }

  if (gesture.includes('l')) left = clamp(startCrop.x + dx, 0, right - minSize);
  if (gesture.includes('r')) right = clamp(startCrop.x + startCrop.w + dx, left + minSize, bounds.w);
  if (gesture.includes('t')) top = clamp(startCrop.y + dy, 0, bottom - minSize);
  if (gesture.includes('b')) bottom = clamp(startCrop.y + startCrop.h + dy, top + minSize, bounds.h);

  if (gesture === 'tm' || gesture === 'bm') {
    left = startCrop.x;
    right = startCrop.x + startCrop.w;
  }
  if (gesture === 'ml' || gesture === 'mr') {
    top = startCrop.y;
    bottom = startCrop.y + startCrop.h;
  }

  return {
    x: left,
    y: top,
    w: right - left,
    h: bottom - top
  };
}

module.exports = {
  hitCropHandle,
  updateCropFromGesture
};
