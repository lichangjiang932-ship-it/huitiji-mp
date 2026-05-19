// 校验 book.js 加入 applyFilter & rawList，pickSub 触发 refilter
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const src = fs.readFileSync(path.join(__dirname, '../miniprogram/pages/book/book.js'), 'utf8');

assert.ok(/rawList:\s*\[\]/.test(src), 'book.js should declare rawList');
assert.ok(/applyFilter\(\)/.test(src), 'book.js should declare applyFilter');
assert.ok(/this\.applyFilter\(\)/.test(src), 'pickSub should re-apply filter');
assert.ok(/'\u4fe1\u606f\u6280\u672f'/.test(src), 'book.js subjects should include 信息技术');
assert.ok(/'\u5176\u4ed6'/.test(src), 'book.js subjects should include 其他');
console.log('book applyFilter ok');
