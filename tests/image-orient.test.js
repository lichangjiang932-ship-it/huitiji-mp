// tests/image-orient.test.js
// 上传前 EXIF 方向归正（修「竖拍的题上传后横躺」）：
//   - orientation:'up' / 读不到 → 快路径，原样返回，不建 canvas
//   - orientation:'right'（顺 90，竖拍最常见）→ 走 canvas、宽高互换、返回新临时路径
//   - getImageInfo fail / canvasToTempFilePath fail → fail-open 返回原路径，绝不阻断上传
// 用假 wx 全局跑真实模块逻辑（无微信运行时）。
const assert = require('assert');
const fs = require('fs');
const path = require('path');

const MODULE = path.join('..', 'miniprogram', 'utils', 'image-orient.js');

// 每个用例用独立 wx mock，装好后 fresh require 模块
function withWx(wx, fn) {
  global.wx = wx;
  delete require.cache[require.resolve(MODULE)];
  const mod = require(MODULE);
  return fn(mod);
}

// 可配置的假 canvas：记录是否被创建、以何尺寸
function makeCanvasCapture(state, { toTempOk = true } = {}) {
  return {
    createOffscreenCanvas({ width, height }) {
      state.created = true;
      state.canvasW = width;
      state.canvasH = height;
      return {
        getContext() {
          return { translate() {}, scale() {}, rotate() {}, drawImage() {} };
        },
        createImage() {
          const img = {};
          // 异步触发 onload，模拟图片解码完成
          setTimeout(() => { if (img.onload) img.onload(); }, 0);
          return img;
        },
      };
    },
    canvasToTempFilePath({ success, fail }) {
      if (toTempOk) { success && success({ tempFilePath: '/tmp/rotated.jpg' }); }
      else { fail && fail(new Error('canvas_to_temp_fail')); }
    },
  };
}

async function run() {
  // ① 快路径：orientation 'up' → 原样返回，不建 canvas
  {
    const state = {};
    await withWx({
      getImageInfo({ success }) { success({ width: 800, height: 1200, orientation: 'up' }); },
      ...makeCanvasCapture(state),
    }, async (mod) => {
      const out = await mod.normalizeOrientation('/tmp/orig.jpg');
      assert.strictEqual(out, '/tmp/orig.jpg', 'up 应原样返回');
      assert.strictEqual(state.created, undefined, 'up 不应创建 canvas（快路径）');
    });
  }

  // ② 读不到方向（老图/无 EXIF，success 无 orientation 字段）→ 快路径原样返回
  {
    const state = {};
    await withWx({
      getImageInfo({ success }) { success({ width: 800, height: 1200 }); }, // 无 orientation
      ...makeCanvasCapture(state),
    }, async (mod) => {
      const out = await mod.normalizeOrientation('/tmp/orig.jpg');
      assert.strictEqual(out, '/tmp/orig.jpg', '无 orientation 应原样返回');
      assert.strictEqual(state.created, undefined, '无 orientation 不应建 canvas');
    });
  }

  // ③ orientation 'right'（顺 90）→ 走 canvas、宽高互换、返回新临时路径
  {
    const state = {};
    await withWx({
      getImageInfo({ success }) { success({ width: 1200, height: 800, orientation: 'right' }); },
      ...makeCanvasCapture(state),
    }, async (mod) => {
      const out = await mod.normalizeOrientation('/tmp/orig.jpg');
      assert.strictEqual(out, '/tmp/rotated.jpg', 'right 应返回旋转后的新临时路径');
      assert.strictEqual(state.created, true, 'right 应创建 canvas');
      // ±90° 输出画布宽高互换：原图 1200x800 → 画布 800x1200
      assert.strictEqual(state.canvasW, 800, '±90° 画布宽=原高');
      assert.strictEqual(state.canvasH, 1200, '±90° 画布高=原宽');
    });
  }

  // ④ getImageInfo 失败 → fail-open 原样返回，不抛
  {
    await withWx({
      getImageInfo({ fail }) { fail(new Error('no such file')); },
      ...makeCanvasCapture({}),
    }, async (mod) => {
      const out = await mod.normalizeOrientation('/tmp/orig.jpg');
      assert.strictEqual(out, '/tmp/orig.jpg', 'getImageInfo 失败应 fail-open 返回原路径');
    });
  }

  // ⑤ canvasToTempFilePath 失败 → fail-open 原样返回
  {
    await withWx({
      getImageInfo({ success }) { success({ width: 1200, height: 800, orientation: 'right' }); },
      ...makeCanvasCapture({}, { toTempOk: false }),
    }, async (mod) => {
      const out = await mod.normalizeOrientation('/tmp/orig.jpg');
      assert.strictEqual(out, '/tmp/orig.jpg', 'canvasToTempFilePath 失败应 fail-open 返回原路径');
    });
  }

  // ⑥ 空入参不炸
  {
    await withWx({ getImageInfo() {}, ...makeCanvasCapture({}) }, async (mod) => {
      const out = await mod.normalizeOrientation('');
      assert.strictEqual(out, '', '空入参原样返回');
    });
  }

  // ⑦ 静态：cloud.js uploadImage 必须调用 normalizeOrientation（防以后被摘掉）
  const cloudSrc = fs.readFileSync(path.join(__dirname, '..', 'miniprogram/utils/cloud.js'), 'utf8');
  assert.ok(/normalizeOrientation/.test(cloudSrc) && /image-orient/.test(cloudSrc),
    'cloud.js uploadImage 应调用 image-orient.normalizeOrientation 归正方向');

  delete global.wx;
  console.log('image-orient ok');
}

run().catch((e) => { console.error(e); process.exit(1); });
