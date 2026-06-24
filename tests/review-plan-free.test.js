// 回归：全免费阶段解锁 AI 定制复习方案（VIP 真支付未上线，否则功能死路）。
// 可逆：前端 REQUIRE_VIP / 云端 env REVIEW_PLAN_REQUIRE_VIP 同一开关，默认放行。
//
// 2026-06-02: AI 详情页搬到独立 review-plan，闸门也跟着搬过去；method 只保留入口卡。
const assert = require('assert');
const fs = require('fs');
const path = require('path');
function read(p) { return fs.readFileSync(path.join(__dirname, '..', p), 'utf8'); }

// —— 前端 review-plan.js：闸门走开关，默认 false（免费）——
const planJs = read('miniprogram/packageTool/review-plan/review-plan.js');
assert.ok(/const REQUIRE_VIP = false/.test(planJs),
  'review-plan 应有 REQUIRE_VIP 开关，默认 false（全免费解锁）');
assert.ok(/if \(REQUIRE_VIP && !this\.data\.isVip\)/.test(planJs),
  'onGenAI 仅在 REQUIRE_VIP 模式才拦非 VIP（不再无条件拦）');
assert.ok(!/if \(!this\.data\.isVip\) \{/.test(planJs),
  '不应再有无条件的 !isVip 拦截');
assert.ok(/requireVip: REQUIRE_VIP/.test(planJs),
  'requireVip 应下发给 wxml 控制角标/文案');

// —— 前端 review-plan.wxml：VIP 角标仅在 requireVip 时显示 ——
const planWxml = read('miniprogram/packageTool/review-plan/review-plan.wxml');
assert.ok(/wx:if="\{\{requireVip\}\}"/.test(planWxml),
  'VIP 角标应仅在 requireVip 时显示');

// —— 前端 method.js：AI 详情已搬走，只剩入口跳转（路径走 utils/routes.js）——
const methodJs = read('miniprogram/packageTool/method/method.js');
assert.ok(/goReviewPlan/.test(methodJs),
  'method 应保留入口跳转 goReviewPlan');
assert.ok(/require\(['"]\.\.\/\.\.\/utils\/routes\.js['"]\)/.test(methodJs) && /R\.reviewPlan\(\)/.test(methodJs),
  'goReviewPlan 应通过 utils/routes.js 跳转（R.reviewPlan）');
assert.ok(!/onGenAI/.test(methodJs),
  'method 不再包含 onGenAI（已搬到 review-plan）');

// —— routes.js 单源：reviewPlan() 返回正确路径 ——
const R = require('../miniprogram/utils/routes.js');
assert.strictEqual(R.reviewPlan(), '/packageTool/review-plan/review-plan',
  'routes.reviewPlan() 应返回 /packageTool/review-plan/review-plan');

// —— 云端 verifyReviewVip：默认放行，仅 env=1 才强制 VIP ——（拆分后在 text-ops.js）
const cloud = read('cloudfunctions/aiAnalyzeWrong/index.js') + '\n' + read('cloudfunctions/aiAnalyzeWrong/text-ops.js');
assert.ok(/process\.env\.REVIEW_PLAN_REQUIRE_VIP !== '1'\) return null/.test(cloud),
  'verifyReviewVip 默认放行，仅 REVIEW_PLAN_REQUIRE_VIP=1 才强制 VIP');
// 闸门本体仍在（可恢复）
assert.ok(/code: 'vip_required'/.test(cloud),
  'VIP 闸门逻辑仍保留（接真支付后置 env 即恢复）');

console.log('review plan free-phase unlock ok');
