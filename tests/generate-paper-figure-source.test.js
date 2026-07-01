// tests/generate-paper-figure-source.test.js
// 图形源按 figureSource 选图：
//   · figureSource==='erased' → 裁【去手写图】(erasedFileID)，坐标自洽、图形干净（推荐路径）
//   · figureSource!=='erased'/缺省 → 裁【原图】(imageFileID)（老数据不回归）
//   · 越权 fileID / rect 非法 → 跳过
// 另验 RENDER_VERSION 已升到 3（放开去手写图作图形源，旧组卷需强制重生成）。
const assert = require('assert');
const Module = require('module');

const orig = Module.prototype.require;
Module.prototype.require = function (id) {
  if (id === 'wx-server-sdk') {
    return {
      DYNAMIC_CURRENT_ENV: 'dynamic',
      init: () => {},
      database: () => ({ command: { in: () => ({}), lt: () => ({}), inc: () => ({}) }, serverDate: () => new Date() }),
      getWXContext: () => ({ OPENID: 'test' }),
      uploadFile: async () => ({ fileID: 'cloud://x' }),
      getTempFileURL: async () => ({ fileList: [] }),
      deleteFile: async () => ({})
    };
  }
  return orig.apply(this, arguments);
};
const path = require('path');
const gp = require(path.join(__dirname, '..', 'cloudfunctions', 'generatePaper', 'index.js'));
Module.prototype.require = orig;

const PF = gp._pickFigureSource;
assert.strictEqual(typeof PF, 'function', '_pickFigureSource 应导出');

const OPENID = 'oUSER123';
const ownErased = `cloud://e.x/erased/${OPENID}/clean.jpg`;
const ownImg = `cloud://e.x/wrong/${OPENID}/abc.jpg`;
const ownFig = `cloud://e.x/quark-figure/${OPENID}/1.jpg`;
const otherErased = `cloud://e.x/erased/oOTHER999/clean.jpg`;
const rect = { nx: 0.2, ny: 0.3, nw: 0.4, nh: 0.25 };

// ============ 1) figureSource==='erased' → 裁去手写图 ============
{
  const r = PF({ figureSource: 'erased', erasedFileID: ownErased, imageFileID: ownImg, figureRect: rect }, OPENID);
  assert.ok(r, 'erased 源应返回图形源');
  assert.strictEqual(r.fileID, ownErased, '应裁去手写图(erasedFileID)');
  assert.deepStrictEqual(r.crop, rect, 'crop=figureRect(去手写图坐标)');
}

// ============ 2) figureSource 缺省 → 裁原图（老数据不回归）============
{
  const r = PF({ imageFileID: ownImg, figureRect: rect }, OPENID);
  assert.ok(r, '缺省 figureSource 应返回原图源');
  assert.strictEqual(r.fileID, ownImg, 'figureSource 缺省 → 裁原图');
  assert.deepStrictEqual(r.crop, rect, 'crop=figureRect');
}

// ============ 3) figureSource==='original' 显式 → 裁原图 ============
{
  const r = PF({ figureSource: 'original', imageFileID: ownImg, erasedFileID: ownErased, figureRect: rect }, OPENID);
  assert.strictEqual(r && r.fileID, ownImg, "figureSource='original' → 裁原图，不碰去手写图");
}

// ============ 4) erased 标记但去手写图越权 → 不裁去手写图，回退原图 ============
{
  const r = PF({ figureSource: 'erased', erasedFileID: otherErased, imageFileID: ownImg, figureRect: rect }, OPENID);
  // erased 越权跳过；但 figureSource==='erased' 时原图分支不接（避免拿 erased 坐标裁原图错位）→ null
  assert.strictEqual(r, null, '去手写图越权 + erased 坐标不敢裁原图 → null(只印文字，不错位)');
}

// ============ 5) erased 标记但 rect 非法 → null ============
{
  const r = PF({ figureSource: 'erased', erasedFileID: ownErased, figureRect: { nx: 0.1 } }, OPENID);
  assert.strictEqual(r, null, 'rect 非法 → 无图形源');
}

// ============ 6) figureFileID 仍最优先（夸克切图，整张即图形）============
{
  const r = PF({ figureFileID: ownFig, figureSource: 'erased', erasedFileID: ownErased, figureRect: rect }, OPENID);
  assert.ok(r && r.fileID === ownFig && r.crop === null, 'figureFileID 最优先，crop=null');
}

// ============ 7) 啥都没有 → null ============
assert.strictEqual(PF({}, OPENID), null, '无任何图源 → null');
assert.strictEqual(PF({ figureSource: 'erased' }, OPENID), null, '只有标记无图无 rect → null');

// ============ 8) RENDER_VERSION 已升到 3 ============
assert.strictEqual(typeof gp._RENDER_VERSION, 'number', 'RENDER_VERSION 应导出');
assert.ok(gp._RENDER_VERSION >= 3, 'RENDER_VERSION 应 ≥3（放开去手写图作图形源，旧组卷强制重生成）');

console.log('generate-paper figure-source (erased vs original) ok');
