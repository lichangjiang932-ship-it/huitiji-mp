// P1-9 缩略图分级 + P2-13 空状态约定检查
//   1) subject-list.wxml 列表项必须优先渲染 thumbPath 本地缩略图，原图分支仅兜底
//   2) subject-list.js 必须有缩略图预热队列（_queueThumbs/_warmThumbs）且调用 thumbOf
//   3) 滚动到底部必须续批预热（onReachBottom → _warmThumbs）
//   4) docs.wxml 空状态引导卡基于 stats 全 0（wrong 与 paper 都为 0 时出现）
const assert = require('assert');
const fs = require('fs');
const path = require('path');

const wxml = fs.readFileSync(
  path.join(__dirname, '../..', 'miniprogram/packageTool/subject-list/subject-list.wxml'),
  'utf8'
);
const js = fs.readFileSync(
  path.join(__dirname, '../..', 'miniprogram/packageTool/subject-list/subject-list.js'),
  'utf8'
);
const docsWxml = fs.readFileSync(
  path.join(__dirname, '../..', 'miniprogram/pages/docs/docs.wxml'),
  'utf8'
);

const thumbFirstIdx = wxml.indexOf('item.thumbPath');
const imageFileIDIdx = wxml.indexOf('item.imageFileID');
assert.ok(thumbFirstIdx >= 0, '列表项应渲染 thumbPath 缩略图');
assert.ok(imageFileIDIdx < 0 || thumbFirstIdx < imageFileIDIdx,
  'thumbPath 分支应排在 imageFileID 之前（原图仅兜底，防回退直渲原图）');
assert.ok(/_queueThumbs\s*\(/.test(js), 'subject-list.js 应有缩略图预热队列');
assert.ok(/_warmThumbs\s*\(/.test(js), 'subject-list.js 应有分批预热实现');
assert.ok(/Img\.thumbOf\s*\(/.test(js), '预热应调用 thumbOf 本地缩略图');
assert.ok(/onReachBottom\s*\(\s*\)\s*\{\s*this\._warmThumbs/.test(js),
  '滚动到底部应续批预热缩略图');
assert.ok(/stats\.wrong === 0 && stats\.paper === 0/.test(docsWxml),
  'docs 空状态引导卡应基于 stats 全 0（wrong 与 paper）');

console.log('thumb list projection conventions ok');
