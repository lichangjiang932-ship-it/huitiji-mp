// 校验 book.js 加入 applyFilter & rawList，pickSub 触发 refilter
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const src = fs.readFileSync(path.join(__dirname, '../../miniprogram/pages/book/book.js'), 'utf8');
const constants = fs.readFileSync(path.join(__dirname, '../../miniprogram/utils/constants.js'), 'utf8');

// rawList 现挂实例 this._rawList（不进 data，避免大数组过 IPC），applyFilter 从它过滤
assert.ok(/this\._rawList\b/.test(src), 'book.js should keep full list on this._rawList');
assert.ok(/applyFilter\(\)/.test(src), 'book.js should declare applyFilter');
assert.ok(/this\.applyFilter\(\)/.test(src), 'pickSub should re-apply filter');
// 4.1b 后 book.js 从 constants.js 拉 SUBJECTS，检查源头常量完整度
assert.ok(/SUBJECTS/.test(src), 'book.js should reference SUBJECTS from constants');
assert.ok(/'\u4fe1\u606f\u6280\u672f'/.test(constants), 'constants.js SUBJECTS should include 信息技术');
assert.ok(/'\u5176\u4ed6'/.test(constants), 'constants.js SUBJECTS should include 其他');
console.log('book applyFilter ok');
