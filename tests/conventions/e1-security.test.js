// E1 安全/越权
const assert = require('assert');
const fs = require('fs');
const path = require('path');

const erase = fs.readFileSync(path.join(__dirname, '../../cloudfunctions/eraseHandwriting/index.js'), 'utf8');
assert.ok(/cloud\.getWXContext\(\)\.OPENID/.test(erase), 'erase should read openid');
assert.ok(/_openid:\s*openid,\s*imageFileID:\s*fileID/.test(erase), 'erase should check ownership');
assert.ok(/wrongId/.test(erase), 'erase should support wrongId writeback');

const mr = fs.readFileSync(path.join(__dirname, '../../cloudfunctions/markRead/index.js'), 'utf8');
assert.ok(/if \(!openid\)/.test(mr), 'markRead should reject anonymous');
assert.ok(/\.length >= 16/.test(mr), 'markRead should filter local mock ids');
assert.ok(/\(r\.stats && r\.stats\.updated\) \|\| 0/.test(mr), 'markRead should defend stats undefined');

const ai = fs.readFileSync(path.join(__dirname, '../../cloudfunctions/aiAnalyzeWrong/index.js'), 'utf8');
assert.ok(/sanitizeHint/.test(ai), 'aiAnalyze should sanitize hint');
assert.ok(/<<<' \+ hint \+ '>>>/.test(ai), 'aiAnalyze should wrap hint in delimiter');

console.log('E1 security ok');
