// ai-config-timeout.test.js — P0-A: aiAnalyzeWrong 云函数超时必须 >= 120s
// vision 大题 p99 70-90s，再加 AbortController(90s) + refundQuota 时间，原 60s 会被云函数 kill。
const assert = require('assert');
const fs = require('fs');
const path = require('path');

const cfg = JSON.parse(fs.readFileSync(
  path.join(__dirname, '..', 'cloudfunctions', 'aiAnalyzeWrong', 'config.json'),
  'utf8'
));
assert.ok(cfg.timeout >= 120, `aiAnalyzeWrong timeout 必须 >= 120s，当前 ${cfg.timeout}`);

// 同时确认 index.js 里 AbortController 超时 < 云函数总超时，留出 refund 时间
const src = fs.readFileSync(
  path.join(__dirname, '..', 'cloudfunctions', 'aiAnalyzeWrong', 'index.js'),
  'utf8'
);
assert.ok(/AbortController/.test(src), 'aiAnalyzeWrong 必须使用 AbortController');
const m = src.match(/AI_FETCH_TIMEOUT_MS\s*=\s*([\d_]+)/);
assert.ok(m, 'AI_FETCH_TIMEOUT_MS 常量未定义');
const fetchTimeoutMs = Number(m[1].replace(/_/g, ''));
assert.ok(fetchTimeoutMs < cfg.timeout * 1000,
  `AI_FETCH_TIMEOUT_MS(${fetchTimeoutMs}) 必须 < 云函数 timeout(${cfg.timeout * 1000})`);

console.log('ai-config-timeout ok');
