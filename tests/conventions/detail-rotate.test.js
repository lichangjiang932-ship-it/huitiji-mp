// tests/detail-rotate.test.js
// 详情页「旋转90°」手动纠正横躺题图（EXIF 自动转正兜不住的情况）：
//   - 后端 updateWrong 允许写 imageFileID（旋转原图要持久化新 fileID），且 cloud:// 清洗到位
//   - detail.js rotateImage：转当前所见图 → PR.rotateImage90 → uploadImage → 写对应 fileID + 清 figureRect
//   - detail.wxml 左上角旋转按钮（与右上去手写对称）
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const read = (p) => fs.readFileSync(path.join(__dirname, '../..', p), 'utf8');

// ===== 后端：updateWrong 允许 imageFileID =====
const uw = read('cloudfunctions/updateWrong/index.js');
const allowedBlock = uw.match(/const ALLOWED\s*=\s*\[([\s\S]*?)\]/)[1];
assert.ok(/['"]imageFileID['"]/.test(allowedBlock),
  "updateWrong ALLOWED 必须含 'imageFileID'（旋转原图重写 fileID 要持久化）");
// cloud:// 清洗分支要覆盖 imageFileID
assert.ok(/imageFileID['"]?\s*\)[\s\S]{0,120}cloud:\\\/\\\/|imageFileID[\s\S]{0,120}\/\^cloud/.test(uw)
  || /k === 'imageFileID'/.test(uw)
  || /erasedFileID'\s*\|\|\s*k === 'answerImageFileID'\s*\|\|\s*k === 'imageFileID'/.test(uw),
  'updateWrong cleanField 应把 imageFileID 并入 cloud:// 校验分支');
// 不能误伤既有归属字段禁令（imageFileID 非归属字段；grade/bookId 仍必须被禁。
// subject 自 2026-09 起单独开放给 updateWrong，见 update-wrong-allow.test.js）
for (const banned of ['grade', 'bookId']) {
  assert.ok(!allowedBlock.split(',').map(s => s.replace(/['"\s]/g, '')).includes(banned),
    `updateWrong ALLOWED 仍不应含归属字段 ${banned}`);
}

// ===== 前端：detail.js rotateImage =====
const dj = read('miniprogram/pages/detail/detail.js');
assert.ok(/rotateImage\s*\(\)/.test(dj) || /async rotateImage\s*\(/.test(dj),
  'detail.js 应有 rotateImage 方法');
assert.ok(/PR\.rotateImage90\(/.test(dj),
  'rotateImage 应复用 PR.rotateImage90 做画布旋转');
assert.ok(/uploadImage\(/.test(dj),
  'rotateImage 应重新 uploadImage 拿新 fileID');
// 关键不回归：旋转必须清 figureRect（否则组卷按旧坐标裁错）
assert.ok(/figureRect:\s*null/.test(dj),
  'rotateImage 必须清空 figureRect（旧裁剪框与新方向错位，组卷会裁错）');
// 门禁 + 防重入
assert.ok(/rotateImage[\s\S]{0,120}Access\.ensureAccess\(\)/.test(dj),
  'rotateImage 应过 Access.ensureAccess 门禁');
assert.ok(/this\.data\.rotating/.test(dj), 'rotateImage 应有 rotating 防重入');

// ===== 前端：detail.wxml 左上按钮 =====
const dw = read('miniprogram/pages/detail/detail.wxml');
assert.ok(/img-actions-left/.test(dw), 'detail.wxml 应有左上 img-actions-left 容器');
assert.ok(/bindtap="rotateImage"/.test(dw), 'detail.wxml 应有旋转按钮绑 rotateImage');

// ===== 样式对称 =====
const dwss = read('miniprogram/pages/detail/detail.wxss');
assert.ok(/\.img-actions-left\s*\{[^}]*left:\s*24rpx/.test(dwss),
  'detail.wxss .img-actions-left 应定位左上（left:24rpx）');

console.log('detail-rotate ok');
