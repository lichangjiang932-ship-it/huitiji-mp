// base-url-whitelist.test.js
// Contract test for aiAnalyzeWrong BASE_URL allowlist.

const assert = require('assert');
const fs = require('fs');
const path = require('path');

const src = fs.readFileSync(
  path.join(__dirname, '..', 'cloudfunctions', 'aiAnalyzeWrong', 'index.js'),
  'utf8'
);

const m = src.match(/const BASE_URL_WHITELIST\s*=\s*\[([\s\S]*?)\];/);
assert.ok(m, 'BASE_URL_WHITELIST not found');
// eslint-disable-next-line no-new-func
const WHITELIST = new Function('return [' + m[1] + ']')();
assert.ok(Array.isArray(WHITELIST) && WHITELIST.length > 0, 'whitelist not parseable');

function allowed(u) {
  return WHITELIST.some(r => r.test(u + '/'));
}

[
  'https://api.xiaomi.com/v1',
  'https://api.gateway.xiaomi.com/v1',
  'https://api.xiaomi.com:8080/v1',
  'https://xiaomi.com/v1',
  'https://api.mi.com/v1',
  'https://api.xiaomimimo.com/v1',
  'https://xiaomimimo.com/v1',
  'https://api.miopenai.com/v1',
  'https://tokenhub.tencentmaas.com/v1',
].forEach(u => assert.strictEqual(allowed(u), true, 'should allow: ' + u));

[
  'https://api.openai.com/v1',
  'https://api.xiaomi.com.evil.com/v1',
  'https://evil.com/xiaomi.com/v1',
  'http://api.xiaomi.com/v1',
  'https://api.xiaomi-fake.com/v1',
  'https://api.xiaomimimo.com.evil.com/v1',
  'https://tokenhub.tencentmaas.com.evil.com/v1',
  'ftp://api.xiaomi.com/v1',
  'http://127.0.0.1:8080/v1',
  'http://localhost:3000/v1',
].forEach(u => assert.strictEqual(allowed(u), false, 'should reject: ' + u));

console.log('base-url-whitelist ok');
