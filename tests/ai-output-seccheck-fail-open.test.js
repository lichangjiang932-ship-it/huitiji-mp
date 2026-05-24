// ai-output-seccheck-fail-open.test.js — P1-3
//
// 验证 aiAnalyzeWrong 末段 msgSecCheck 的 fail-open 行为：
// - 87014 / risky / content 命中 → 仍然 fail-closed（return content_blocked + 回滚配额）
// - SDK 异常（如 系统忙 / quota / network） → fail-open（继续走下去，不再丢弃 AI 结果）
//
// 由于云函数 main 依赖 wx-server-sdk，无法直接 require。这里走源码 grep + 行为契约 review。

const assert = require('assert');
const fs = require('fs');
const path = require('path');

const src = fs.readFileSync(
  path.join(__dirname, '..', 'cloudfunctions', 'aiAnalyzeWrong', 'index.js'),
  'utf8'
);

// 1. refundQuota 存在
assert.ok(/async function refundQuota\(openid\)/.test(src), 'refundQuota function missing');

// 2. refundQuota 至少被调 6 次（图片下载/sec拒/dataUri/网络/json解析/输出risky等）
const refundCalls = (src.match(/await refundQuota\(openid\)/g) || []).length;
assert.ok(refundCalls >= 6, `refundQuota call count too low: ${refundCalls}`);

// 3. msgSecCheck 末段：SDK 异常分支必须是 fail-open（不再 return content_blocked）
//    通过 source-block 切片定位 catch (secErr) 段
const msgSec = src.slice(src.indexOf('msgSecCheck'));
const catchIdx = msgSec.indexOf('catch (secErr)');
assert.ok(catchIdx > 0, 'msgSecCheck catch block missing');
const catchBlock = msgSec.slice(catchIdx, catchIdx + 2000);

// 命中 87014/risky 必须仍 return content_blocked
assert.ok(
  /87014\|risky\|content/.test(catchBlock) && /ai_output_risky/.test(catchBlock),
  'risky branch should still return content_blocked / ai_output_risky'
);

// SDK 异常分支必须出现 fail-open 标记（不再 return content_blocked + sec_check_error）
assert.ok(
  /fail-open/i.test(catchBlock),
  'SDK exception branch should be fail-open per P1-3'
);
assert.ok(
  !/return\s*{\s*ok:\s*false,\s*msg:\s*'content_blocked',\s*reason:\s*'sec_check_error'/.test(catchBlock),
  'old fail-closed sec_check_error return should be removed'
);

// 落 error_log 以便运维抓 SDK 异常
assert.ok(
  /ai_msg_seccheck_sdk_error/.test(catchBlock),
  'SDK exception should write error_log type ai_msg_seccheck_sdk_error'
);

console.log('ai-output-seccheck-fail-open ok');
