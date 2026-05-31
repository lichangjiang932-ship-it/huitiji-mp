// tests/preview-rect.test.js · Batch B1
// 给 preview.js 的纯函数 helpers/rect.js 加测试网兜。
// preview.js 本体 (499 行 + 51 setData) 拆 behaviors 推到 v0.5；
// 当前先把已经抽出的纯函数测起来，v0.5 真拆时回归有依据。

const assert = require('assert');
const path = require('path');

const rect = require(path.join(__dirname, '..', 'miniprogram', 'pages', 'preview', 'helpers', 'rect.js'));

// rectFromPoints: 两点 → 归一矩形
(function rectFromPointsBasics() {
  assert.deepStrictEqual(rect.rectFromPoints(10, 20, 50, 80), { x: 10, y: 20, w: 40, h: 60 });
  // 反向起止也归一
  assert.deepStrictEqual(rect.rectFromPoints(50, 80, 10, 20), { x: 10, y: 20, w: 40, h: 60 });
  // 零长度（误触）
  assert.deepStrictEqual(rect.rectFromPoints(5, 5, 5, 5), { x: 5, y: 5, w: 0, h: 0 });
})();

// isTooSmall: 误触守门
(function isTooSmallBoundary() {
  assert.strictEqual(rect.isTooSmall(null), true, 'null 视为太小');
  assert.strictEqual(rect.isTooSmall({ w: 23, h: 100 }), true, 'w<24 太小');
  assert.strictEqual(rect.isTooSmall({ w: 100, h: 23 }), true, 'h<24 太小');
  assert.strictEqual(rect.isTooSmall({ w: 24, h: 24 }), false, '恰好 24 不算');
  assert.strictEqual(rect.isTooSmall({ w: 10, h: 10 }, 5), false, '自定义阈值');
})();

// cropRectToImageSpace: canvas 坐标 → 图像坐标 + 边界保护
(function cropToImageSpaceBasics() {
  // canvas 100x100，图像 1000x1000，crop 在 canvas 上的 (10,10,50,50) → image 上 (100,100,500,500)
  const r = rect.cropRectToImageSpace({ x: 10, y: 10, w: 50, h: 50 }, 100, 100, 1000, 1000);
  assert.deepStrictEqual(r, { sx: 100, sy: 100, sw: 500, sh: 500 });

  // 任一维度缺失返 null
  assert.strictEqual(rect.cropRectToImageSpace(null, 100, 100, 1000, 1000), null);
  assert.strictEqual(rect.cropRectToImageSpace({ x: 0, y: 0, w: 10, h: 10 }, 0, 100, 1000, 1000), null);

  // 越界保护：crop 超出图像边界，sw/sh 被夹到剩余
  const clipped = rect.cropRectToImageSpace({ x: 90, y: 90, w: 50, h: 50 }, 100, 100, 1000, 1000);
  assert.strictEqual(clipped.sx, 900);
  assert.strictEqual(clipped.sw, 100, 'sw 被夹到 1000-900');
})();

// computeOutputSize: 单边 cap 等比缩放
(function computeOutputSizeBasics() {
  // 3000x1500，cap 2000 → scale = 2000/3000，destW=2000, destH=1000
  const r1 = rect.computeOutputSize(3000, 1500);
  assert.strictEqual(r1.destW, 2000);
  assert.strictEqual(r1.destH, 1000);

  // 小于 cap 不放大
  const r2 = rect.computeOutputSize(500, 300);
  assert.strictEqual(r2.destW, 500);
  assert.strictEqual(r2.destH, 300);
  assert.strictEqual(r2.scale, 1);

  // 自定义 cap
  const r3 = rect.computeOutputSize(1000, 500, 100);
  assert.strictEqual(r3.destW, 100);
  assert.strictEqual(r3.destH, 50);
})();

// strokeD: 笔触 → SVG path
(function strokeDBasics() {
  assert.strictEqual(rect.strokeD(null), '');
  assert.strictEqual(rect.strokeD({ points: [] }), '');
  assert.strictEqual(rect.strokeD({ points: [[10, 20]] }), 'M10 20');
  assert.strictEqual(
    rect.strokeD({ points: [[1, 2], [3, 4], [5, 6]] }),
    'M1 2 L3 4 L5 6'
  );
})();

// snapshotPageState / restorePageState 配对
(function snapshotRestoreRoundTrip() {
  const data = {
    rects: [{ x: 0, y: 0, w: 10, h: 10 }],
    pendingRect: { x: 1, y: 1, w: 5, h: 5 },
    pendingIsFull: true,
    annotations: ['a', 'b'],
    crop: { x: 2, y: 2 },
    erasedSrc: 'foo.png',
    irrelevant: 'should be dropped'
  };
  const snap = rect.snapshotPageState(data);
  assert.strictEqual(snap.irrelevant, undefined, '快照不带无关字段');
  assert.strictEqual(snap.printMode, undefined, 'printMode 已下线，不应进入快照');
  assert.strictEqual(snap.printSrc, undefined, 'printSrc 已下线，不应进入快照');

  const restored = rect.restorePageState(snap, 'orig.png');
  assert.strictEqual(restored.imgSrc, 'orig.png');
  assert.strictEqual(restored.erasedSrc, 'foo.png');
  assert.strictEqual(restored.printMode, undefined, '复原也不应再带 printMode');
  assert.deepStrictEqual(restored.rects, data.rects);

  // 兼容老格式：saved 直接是 rects 数组
  const legacy = rect.restorePageState([{ x: 9, y: 9, w: 9, h: 9 }], 'old.png');
  assert.strictEqual(legacy.rects.length, 1);
  assert.strictEqual(legacy.pendingRect, null);
})();

console.log('preview-rect ok');
