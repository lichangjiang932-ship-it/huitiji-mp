// 云函数平台超时可较长，但小程序同步等待约 60s；上游 AI 必须更早主动超时退款。
const assert = require('assert');
const fs = require('fs');
const path = require('path');

const cfg = JSON.parse(fs.readFileSync(
  path.join(__dirname, '../..', 'cloudfunctions', 'aiAnalyzeWrong', 'config.json'),
  'utf8'
));
assert.ok(cfg.timeout >= 120, `aiAnalyzeWrong timeout 必须 >= 120s，当前 ${cfg.timeout}`);

// 同时确认 index.js 里 AbortController 超时 < 云函数总超时，留出 refund 时间
const src = fs.readFileSync(
  path.join(__dirname, '../..', 'cloudfunctions', 'aiAnalyzeWrong', 'index.js'),
  'utf8'
);
assert.ok(/AbortController/.test(src), 'aiAnalyzeWrong 必须使用 AbortController');
const m = src.match(/AI_FETCH_TIMEOUT_MS\s*=\s*([\d_]+)/);
assert.ok(m, 'AI_FETCH_TIMEOUT_MS 常量未定义');
const fetchTimeoutMs = Number(m[1].replace(/_/g, ''));
assert.ok(fetchTimeoutMs < cfg.timeout * 1000,
  `AI_FETCH_TIMEOUT_MS(${fetchTimeoutMs}) 必须 < 云函数 timeout(${cfg.timeout * 1000})`);
assert.ok(fetchTimeoutMs <= 40_000,
  `AI_FETCH_TIMEOUT_MS(${fetchTimeoutMs}) 必须给 60s 客户端上限留足收尾时间`);
assert.ok(/Promise\.race\(\[model\.generateText\(sdkPayload\), timeout\]\)/.test(src),
  'CloudBase SDK path must have an outer timeout guard');
assert.ok(/const textBody = await response\.text\(\)/.test(src),
  'HTTP path must keep AbortController active until the complete response body is read');
assert.ok(/response\.body\.destroy\(\)/.test(src),
  'HTTP timeout must directly destroy a stuck response stream');
assert.ok(/remaining - AI_REQUEST_ABORT_LEAD_MS/.test(src),
  'HTTP abort must run before the outer hard deadline so the socket can close cleanly');
assert.strictEqual((src.match(/model\.generateText\(sdkPayload\)/g) || []).length, 1,
  'CloudBase SDK path must not retry and cross the client deadline');
assert.ok(cfg.permissions.openapi.includes('security.imgSecCheck'));
assert.ok(cfg.permissions.openapi.includes('security.msgSecCheck'));

console.log('ai-config-timeout ok');
