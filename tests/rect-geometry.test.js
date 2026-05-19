const assert = require('assert');
const {
  hitCropHandle,
  updateCropFromGesture
} = require('../miniprogram/utils/rect-geometry.js');

const crop = { x: 20, y: 30, w: 200, h: 160 };

assert.strictEqual(hitCropHandle(crop, 20, 30), 'tl');
assert.strictEqual(hitCropHandle(crop, 120, 30), 'tm');
assert.strictEqual(hitCropHandle(crop, 220, 110), 'mr');
assert.strictEqual(hitCropHandle(crop, 120, 110), 'move');

assert.deepStrictEqual(
  updateCropFromGesture(crop, 'move', 30, 40, { w: 320, h: 320 }),
  { x: 50, y: 70, w: 200, h: 160 }
);

assert.deepStrictEqual(
  updateCropFromGesture(crop, 'br', 40, 30, { w: 320, h: 320 }),
  { x: 20, y: 30, w: 240, h: 190 }
);

assert.deepStrictEqual(
  updateCropFromGesture(crop, 'tl', -40, -50, { w: 320, h: 320 }),
  { x: 0, y: 0, w: 220, h: 190 }
);

assert.deepStrictEqual(
  updateCropFromGesture(crop, 'br', -500, -500, { w: 320, h: 320 }),
  { x: 20, y: 30, w: 48, h: 48 }
);

console.log('rect geometry ok');
