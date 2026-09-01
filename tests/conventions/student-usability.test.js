// Batch K · 第八轮（学生易用性）
const assert = require('assert');
const fs = require('fs');
const path = require('path');
function read(p) { return fs.readFileSync(path.join(__dirname, '../..', p), 'utf8'); }
// eslint-disable-next-line no-unused-vars
function exists(p) { return fs.existsSync(path.join(__dirname, '../..', p)); }

// K1 上一道/下一道
const djs = read('miniprogram/pages/detail/detail.js');
assert.ok(/_loadSiblings/.test(djs) && /goPrev/.test(djs) && /goNext/.test(djs),
  'detail.js should expose siblings nav (goPrev/goNext)');
assert.ok(/hasPrev/.test(djs) && /hasNext/.test(djs),
  'detail.js should compute hasPrev/hasNext');
const dxml = read('miniprogram/pages/detail/detail.wxml');
assert.ok(/top-nav-btn/.test(dxml) && /goPrev/.test(dxml) && /goNext/.test(dxml),
  'detail.wxml should render top-nav buttons');
assert.ok(/curIdx \+ 1.*siblings\.length/.test(dxml),
  'detail.wxml should show "n / total" indicator');

// K2 答案默认展开
assert.ok(/showAnswer:\s*true/.test(djs), 'detail.showAnswer should default to true');

// K11 复制答案
assert.ok(/copyAnswer/.test(djs) && /setClipboardData/.test(djs),
  'detail.copyAnswer should write to clipboard');
assert.ok(/copyAnswer/.test(dxml), 'detail.wxml should have copy button');

// K3 错题本英文 Buchao 已删
for (const p of ['miniprogram/packageMore/newbook/newbook.wxml', 'miniprogram/pages/home/home.wxml', 'miniprogram/pages/book/book.wxml']) {
  assert.ok(!/Buchao/.test(read(p)), p + ' should not contain old "Buchao"');
}
// newbook 默认名应为空
const nbjs = read('miniprogram/packageMore/newbook/newbook.js');
assert.ok(/name:\s*'',/.test(nbjs), 'newbook default name should be empty');

// K5 批量删
const wjs = read('miniprogram/pages/wrong/wrong.js');
assert.ok(/batchDelete/.test(wjs), 'wrong.js should expose batchDelete');
const wxml = read('miniprogram/pages/wrong/wrong.wxml');
assert.ok(/batchDelete/.test(wxml), 'wrong.wxml should have batchDelete button');

// K6 快筛
assert.ok(/quickFilter/.test(wjs) && /pickQuick/.test(wjs),
  'wrong.js should support quickFilter');
assert.ok(/qtab/.test(wxml) && /还要练/.test(wxml) && /会了/.test(wxml),
  'wrong.wxml should render quick filter chips');

// K9 home FAB 拍错题
const hxml = read('miniprogram/pages/home/home.wxml');
assert.ok(/fab-shoot/.test(hxml) && /拍错题/.test(hxml),
  'home should expose primary 拍错题 FAB');

// K10 hint 可关
assert.ok(/hintDismissed/.test(read('miniprogram/pages/home/home.js')),
  'home should track hintDismissed');
assert.ok(/dismissHint/.test(hxml), 'home.wxml should have hint close button');

console.log('K batch ok');
