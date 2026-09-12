// ai-output-seccheck-fail-open.test.js — P1-3
//
// 验证 aiAnalyzeWrong 末段审核严格 fail-closed，并委托 text-sec 完整分块。
//
// 由于云函数 main 依赖 wx-server-sdk，无法直接 require。这里走源码 grep + 行为契约 review。

const assert = require('assert');
const fs = require('fs');
const path = require('path');

const src = fs.readFileSync(
  path.join(__dirname, '../..', 'cloudfunctions', 'aiAnalyzeWrong', 'index.js'),
  'utf8'
);

// 1. refundQuota 存在
// 2026-07 幂等退款：签名扩为 (openid, chargedDate, idemKey)，idemKey 落 quota_refunds 占位防重复退。
assert.ok(/async function refundQuota\(openid[^)]*\)/.test(src), 'refundQuota function missing');
assert.ok(/quota_refunds/.test(src), 'refundQuota must write an idempotency marker');

// 2. 退款至少覆盖 6 个失败点；同步图片链路使用带唯一键的 refundSyncInvocation 防重复退。
const refundCalls = (src.match(/await (?:refundQuota\(openid|refundSyncInvocation\(invocation)/g) || []).length;
assert.ok(refundCalls >= 6, `refundQuota call count too low: ${refundCalls}`);

// 3. AI 输出不得自行截到 2500 字；必须交给统一网关并显式 failClosed。
const outputBlock = src.slice(src.indexOf('async function runAIOutputSecCheck'), src.indexOf('// 文本类 AI op'));
assert.ok(/TS\.check\(cloud, openid, aiTextForCheck, \{ failClosed: true \}\)/.test(outputBlock),
  'AI output should use strict text-sec gateway');
assert.ok(!/join\('\\n'\)\.slice\(0,\s*2500\)/.test(outputBlock),
  'AI output must not truncate before chunked review');
// 2026-09：审核拦截退款必须带 idemKey——job 路径裸退（无占位键）会和 failAIJob/清扫器
// 的占位键退款叠加成双退。原断言钉的是裸退形状，随修复一并纠正。
assert.ok(/await refundQuota\(openid, quotaDate, idemKey\)/.test(outputBlock),
  'review failure must refund quota (with idemKey, no double refund)');

const textSec = fs.readFileSync(
  path.join(__dirname, '../..', 'cloudfunctions', 'common', 'lib', 'text-sec.js'),
  'utf8'
);
assert.ok(/offset \+= 2500/.test(textSec), 'text-sec should review all 2500-char chunks');
assert.ok(/if \(failClosed\)/.test(textSec) && /reason: 'sdk_error'/.test(textSec),
  'SDK failures must be rejected in strict mode');

console.log('ai-output-seccheck fail-closed ok');
