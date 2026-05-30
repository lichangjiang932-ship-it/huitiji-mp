// base-url-whitelist.test.js — P1-7: BASE_URL 白名单收紧
//
// 不能 require aiAnalyzeWrong/index.js（依赖 wx-server-sdk）。
// 直接提取 BASE_URL_WHITELIST 正则做契约测试。

const assert = require('assert');
const fs = require('fs');
const path = require('path');

const src = fs.readFileSync(
  path.join(__dirname, '..', 'cloudfunctions', 'aiAnalyzeWrong', 'index.js'),
  'utf8'
);

// 提取白名单数组源码段
const m = src.match(/const BASE_URL_WHITELIST\s*=\s*\[([\s\S]*?)\];/);
assert.ok(m, 'BASE_URL_WHITELIST not found');
// eslint-disable-next-line no-new-func
const WHITELIST = new Function('return [' + m[1] + ']')();
assert.ok(Array.isArray(WHITELIST) && WHITELIST.length > 0, 'whitelist not parseable');

function allowed(u) {
  return WHITELIST.some(r => r.test(u + '/'));
}

// 必须允许 (含 xiaomimimo.com / miopenai.com —— XIAOMI_MIMO_SETUP.md 文档要求)
[
  'https://api.xiaomi.com/v1',
  'https://api.gateway.xiaomi.com/v1',
  'https://api.xiaomi.com:8080/v1',
  'https://xiaomi.com/v1',
  'https://api.mi.com/v1',
  'https://api.xiaomimimo.com/v1',             // 小米 MiMo 官方平台 (P1-7 误删, 已恢复)
  'https://xiaomimimo.com/v1',
  'https://api.miopenai.com/v1',                // 小米 MiOpen 平台
].forEach(u => assert.strictEqual(allowed(u), true, 'should allow: ' + u));

// 必须拒（P0-D: 删除 127.0.0.1/localhost 放行；dev 调试改用 ALLOW_ANY_AI_DOMAIN=1）
[
  'https://api.openai.com/v1',
  'https://api.xiaomi.com.evil.com/v1',
  'https://evil.com/xiaomi.com/v1',
  'http://api.xiaomi.com/v1',                  // 非 localhost http 拒
  'https://api.xiaomi-fake.com/v1',
  'https://api.xiaomimimo.com.evil.com/v1',    // 子域名混淆
  'ftp://api.xiaomi.com/v1',
  'http://127.0.0.1:8080/v1',                  // P0-D: 不再放行本地
  'http://localhost:3000/v1',                  // P0-D: 不再放行本地
].forEach(u => assert.strictEqual(allowed(u), false, 'should reject: ' + u));

console.log('base-url-whitelist ok');
