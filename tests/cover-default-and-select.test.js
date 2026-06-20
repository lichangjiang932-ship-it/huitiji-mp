// tests/cover-default-and-select.test.js
// 守卫近期改动：
//   ① 错题本「默认封面」(方向B)：home.js 不再强制统一，每本优先用自己的 coverImage，
//      没设过的本子与虚拟「全科本」回退 DEFAULT_BOOK_COVER；newbook 默认选中默认封面；单源 cloud-assets。
//   ② 长按进多选（pages/wrong、pages/book 列表项 bindlongpress -> onItemLongPress）。
//   ③ pages/book 列表窗口化（与 pages/wrong 同款，头部计数改用 filteredCount）。
const assert = require('assert');
const fs = require('fs');
const path = require('path');

const read = (rel) => fs.readFileSync(path.join(__dirname, '..', rel), 'utf8');

// ===== ① 默认封面（单源 cloud-assets，可改）=====
const CA = require('../miniprogram/utils/cloud-assets.js');
assert.strictEqual(typeof CA.defaultCoverId, 'function', 'cloud-assets 应导出 defaultCoverId');
assert.strictEqual(typeof CA.defaultCoverIndex, 'function', 'cloud-assets 应导出 defaultCoverIndex');
assert.ok(CA.PRESET_COVER_NAMES.includes(CA.DEFAULT_COVER_NAME),
  'DEFAULT_COVER_NAME 必须是 PRESET_COVER_NAMES 之一');
assert.strictEqual(CA.defaultCoverIndex(), CA.PRESET_COVER_NAMES.indexOf(CA.DEFAULT_COVER_NAME),
  'defaultCoverIndex 应与 DEFAULT_COVER_NAME 在预设中的下标一致');
// 当前环境 PRESET_BUCKET 已配置 → defaultCoverId 指向默认图
assert.ok(CA.defaultCoverId().endsWith('/images/' + CA.DEFAULT_COVER_NAME),
  'defaultCoverId 应指向默认封面文件');

const home = read('miniprogram/pages/home/home.js');
assert.ok(/const\s*\{\s*defaultCoverId\s*\}\s*=\s*require\(/.test(home),
  'home.js 应从 cloud-assets 引入 defaultCoverId（单源）');
assert.ok(/DEFAULT_BOOK_COVER\s*=\s*defaultCoverId\(\)/.test(home),
  'home.js 应用 defaultCoverId() 定义 DEFAULT_BOOK_COVER');
// 每本优先用自己的 coverImage，没设过才回退默认图（可更改的关键）
assert.ok(/coverImage:\s*b\.coverImage\s*\|\|\s*DEFAULT_BOOK_COVER/.test(home),
  'home.js 用户本子应 b.coverImage || DEFAULT_BOOK_COVER（自选优先、默认兜底）');
// 虚拟「全科本」无自有封面 → 直接用默认图（冒号后直接是常量，区别于上面的 b.coverImage ||）
assert.ok(/coverImage:\s*DEFAULT_BOOK_COVER\b/.test(home),
  'home.js 虚拟全科本应用 DEFAULT_BOOK_COVER');
// 不应再有「强制统一」的旧写法 / presetCoverIds 双源
assert.ok(!/UNIFIED_BOOK_COVER/.test(home), 'home.js 不应再强制统一封面（UNIFIED_BOOK_COVER 已移除）');
assert.ok(!/presetCoverIds/.test(home), 'home.js 不应再引用 presetCoverIds');

// newbook 默认选中默认封面（单源 cloud-assets）
const newbook = read('miniprogram/packageMore/newbook/newbook.js');
assert.ok(/defaultCoverIndex/.test(newbook), 'newbook.js 应引入 defaultCoverIndex');
assert.ok(/IMG_COVERS\[defaultCoverIndex\(\)\]/.test(newbook),
  'newbook.js 默认选中项应取 defaultCoverIndex()');

// ===== ② 长按进多选：两个错题本列表页一致 =====
const wrongJs = read('miniprogram/pages/wrong/wrong.js');
const wrongWxml = read('miniprogram/pages/wrong/wrong.wxml');
assert.ok(/onItemLongPress\s*\(/.test(wrongJs), 'wrong.js 应有 onItemLongPress');
assert.ok(/bindlongpress=["']onItemLongPress["']/.test(wrongWxml),
  'wrong.wxml 列表项应 bindlongpress onItemLongPress');

const bookJs = read('miniprogram/pages/book/book.js');
const bookWxml = read('miniprogram/pages/book/book.wxml');
assert.ok(/onItemLongPress\s*\(/.test(bookJs), 'book.js 应有 onItemLongPress');
assert.ok(/bindlongpress=["']onItemLongPress["']/.test(bookWxml),
  'book.wxml 列表项应 bindlongpress onItemLongPress');
assert.ok(/manageMode:\s*true/.test(bookJs), 'book.js 长按应进入 manageMode');

// ===== ③ book 列表窗口化（对齐 wrong.js）=====
assert.ok(/windowSize\s*:\s*\d+/.test(bookJs), 'book.js 应声明 windowSize');
assert.ok(/loadMore\s*\(/.test(bookJs), 'book.js 应有 loadMore');
assert.ok(/onReachBottom\s*\(/.test(bookJs), 'book.js 应接 onReachBottom');
assert.ok(/_filtered/.test(bookJs), 'book.js 应把过滤全集存实例 _filtered（不走 setData）');
assert.ok(/slice\(0,\s*win\)/.test(bookJs), 'book.js applyFilter 应 slice 到 window');
assert.ok(/hasMore/.test(bookWxml), 'book.wxml 应有 hasMore 续载提示');
assert.ok(/filteredCount/.test(bookWxml), 'book.wxml 头部计数应用 filteredCount');
assert.ok(!/共\s*\{\{\s*list\.length\s*\}\}/.test(bookWxml),
  'book.wxml 头部计数不应再用 list.length（窗口化后会少计）');

console.log('cover-default-and-select ok');
