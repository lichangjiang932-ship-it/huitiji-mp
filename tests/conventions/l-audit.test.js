// Batch L · 整体审查后修复
const assert = require('assert');
const fs = require('fs');
const path = require('path');
function read(p) { return fs.readFileSync(path.join(__dirname, '../..', p), 'utf8'); }

// L1: book 跳 detail 必须带 bookId，否则 K1 上下道翻全集而非本错题本
const bjs = read('miniprogram/pages/book/book.js');
assert.ok(/R\.detail\([^)]*bookId|detail\/detail\?id=.*bookId=/.test(bjs),
  'book.openItem should pass bookId to detail for K1 sibling nav');

// L3: detail topbar padding 不能 220rpx (会让 top-nav 挤出去)
const dwxss = read('miniprogram/pages/detail/detail.wxss');
assert.ok(!/\.topbar\s*\{[^}]*88rpx\s+220rpx/.test(dwxss),
  'detail .topbar padding-right should not be 220rpx after adding top-nav');

console.log('L audit ok');
