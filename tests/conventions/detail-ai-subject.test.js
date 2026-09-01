// 校验 detail.js aiAnalyze 在 AI 返回 subject 时会把它写入 updateWrong patch
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const src = fs.readFileSync(path.join(__dirname, '../../miniprogram/pages/detail/detail.js'), 'utf8');

assert.ok(/SUBJECTS_WHITELIST/.test(src), 'detail.js should whitelist AI subjects');
assert.ok(/patch\.subject\s*\?/.test(src), 'updateWrong patch should conditionally include subject');
assert.ok(/patch\.title\s*\?/.test(src), 'updateWrong patch should conditionally include title');
console.log('detail AI subject patch ok');
