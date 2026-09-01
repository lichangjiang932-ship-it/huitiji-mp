// 回归：框选错题页「不裁剪直接下一步没反应」
// 根因：铺满全图的 pendingRect 只在 onImgLoad 里创建，取消裁剪时 src 不变、
// onImgLoad 不再触发 → pendingRect 一直为空 → commitAndSave 静默 return。
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const preview = fs.readFileSync(
  path.join(__dirname, '../..', 'miniprogram/pages/preview/preview.js'), 'utf8');

// —— 修复①：advance() 取消裁剪(无 newSrc)时直接补铺满 pendingRect ——
assert.ok(/else if \(this\.data\.canvasW && this\.data\.canvasH\)/.test(preview),
  'advance 应在无 newSrc 且已知尺寸时直接补 pendingRect');
// 关键：advance 闭包里能直接构造铺满框（不再只依赖 onImgLoad）
const advanceIdx = preview.indexOf('const advance');
assert.ok(advanceIdx > -1, '应有 advance 闭包');
const advanceBlock = preview.slice(advanceIdx, advanceIdx + 900);
assert.ok(/patch\.pendingRect = \{ x: 0, y: 0, w: this\.data\.canvasW/.test(advanceBlock),
  'advance 内应能直接构造铺满 canvas 的 pendingRect');
assert.ok(/patch\.pendingIsFull = true/.test(advanceBlock),
  'advance 内补的铺满框应标记 pendingIsFull');

// —— 修复②：commitAndSave 无 pendingRect 也能推进（不再静默 return） ——
const commitIdx = preview.indexOf('commitAndSave() {');
assert.ok(commitIdx > -1, '应有 commitAndSave');
const commitBlock = preview.slice(commitIdx, commitIdx + 700);
assert.ok(!/commitAndSave\(\) \{\s*if \(!this\.data\.pendingRect\) return;/.test(preview),
  'commitAndSave 不应再「无 pendingRect 直接 return」造成点了没反应');
assert.ok(/if \(this\.data\.rects\.length\) \{ this\.setData\(\{ showPicker: true \}\)/.test(commitBlock),
  '无 pendingRect 但已有框时应直接进选择器');
assert.ok(/rects:\s*\[full\]/.test(commitBlock),
  '无 pendingRect 且无框时应把整张图当一道错题');

// —— 修复③：图片加载失败必须 hideLoading（否则 onLoad 的 mask 一直挂着 → 整页冻结）——
const errIdx = preview.indexOf('onImgError()');
assert.ok(errIdx > -1, '应有 onImgError');
const errBlock = preview.slice(errIdx, errIdx + 200);
assert.ok(/wx\.hideLoading\(\)/.test(errBlock),
  'onImgError 必须 hideLoading，避免图片加载失败时整页卡在「正在打开...」');

console.log('preview commit no-crop ok');
