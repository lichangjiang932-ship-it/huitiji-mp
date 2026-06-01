// 回归：全免费阶段解锁 AI 定制复习方案（VIP 真支付未上线，否则功能死路）。
// 可逆：前端 REQUIRE_VIP / 云端 env REVIEW_PLAN_REQUIRE_VIP 同一开关，默认放行。
const assert = require('assert');
const fs = require('fs');
const path = require('path');
function read(p) { return fs.readFileSync(path.join(__dirname, '..', p), 'utf8'); }

// —— 前端 method.js：闸门走开关，默认 false（免费）——
const methodJs = read('miniprogram/packageTool/method/method.js');
assert.ok(/const REQUIRE_VIP = false/.test(methodJs),
  'method 应有 REQUIRE_VIP 开关，默认 false（全免费解锁）');
assert.ok(/if \(REQUIRE_VIP && !this\.data\.isVip\)/.test(methodJs),
  'onGenAI 仅在 REQUIRE_VIP 模式才拦非 VIP（不再无条件拦）');
assert.ok(!/if \(!this\.data\.isVip\) \{/.test(methodJs),
  '不应再有无条件的 !isVip 拦截');
assert.ok(/requireVip: REQUIRE_VIP/.test(methodJs),
  'requireVip 应下发给 wxml 控制角标/文案');

// —— 前端 method.wxml：VIP 角标 + 文案随 requireVip ——
const methodWxml = read('miniprogram/packageTool/method/method.wxml');
assert.ok(/<text wx:if="\{\{requireVip\}\}" class="ai-badge">VIP<\/text>/.test(methodWxml),
  'VIP 角标应仅在 requireVip 时显示');
assert.ok(/\(!requireVip \|\| isVip\) \?/.test(methodWxml),
  'idle 文案：免费阶段直接显示「点生成」');

// —— 云端 verifyReviewVip：默认放行，仅 env=1 才强制 VIP ——
const cloud = read('cloudfunctions/aiAnalyzeWrong/index.js');
assert.ok(/process\.env\.REVIEW_PLAN_REQUIRE_VIP !== '1'\) return null/.test(cloud),
  'verifyReviewVip 默认放行，仅 REVIEW_PLAN_REQUIRE_VIP=1 才强制 VIP');
// 闸门本体仍在（可恢复）
assert.ok(/code: 'vip_required'/.test(cloud),
  'VIP 闸门逻辑仍保留（接真支付后置 env 即恢复）');

console.log('review plan free-phase unlock ok');
