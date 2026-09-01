// review-plan 独立页 + 后端 stages/goal/risks 字段（2026-06-02）
const assert = require('assert');
const fs = require('fs');
const path = require('path');
function read(p) { return fs.readFileSync(path.join(__dirname, '../..', p), 'utf8'); }
function exists(p) { return fs.existsSync(path.join(__dirname, '../..', p)); }

// ① 新页 4 件套齐全
['js', 'json', 'wxml', 'wxss'].forEach(ext => {
  assert.ok(exists(`miniprogram/packageTool/review-plan/review-plan.${ext}`),
    `review-plan.${ext} 缺失`);
});

// ② app.json packageTool 注册 review-plan
const appJson = JSON.parse(read('miniprogram/app.json'));
const toolPkg = (appJson.subPackages || []).find(p => p.root === 'packageTool');
assert.ok(toolPkg, 'packageTool 子包缺失');
assert.ok(toolPkg.pages.includes('review-plan/review-plan'),
  'packageTool 应注册 review-plan/review-plan');

// ③ review-plan.js：核心方法 + 缓存 key 与 method 共用
const planJs = read('miniprogram/packageTool/review-plan/review-plan.js');
assert.ok(/__review_plan_cache/.test(planJs),
  'review-plan 应用 __review_plan_cache 缓存 key（与 method 共用）');
assert.ok(/onGenAI/.test(planJs) && /aiAnalyzeWrong/.test(planJs) && /op: 'reviewPlan'/.test(planJs),
  'review-plan 应调云端 aiAnalyzeWrong op=reviewPlan');
assert.ok(/_normalizePlan/.test(planJs),
  'review-plan 应有 _normalizePlan 兼容旧/新字段');
assert.ok(/stages/.test(planJs) && /priorities/.test(planJs) && /tips/.test(planJs),
  'review-plan 应消费 stages/priorities/tips 字段');
// 闸门：零打扰决策——不再有儿童 AI 授权闸门，仅保留「先同意隐私协议」检查
assert.ok(/privacyAgreed/.test(planJs),
  'review-plan 应有隐私协议同意闸门');
assert.ok(!/ageGroup === 'minor'/.test(planJs),
  'review-plan 不应再有未成年人 AI 授权闸门');

// ④ wxml：精致 UI 关键元素
const planWxml = read('miniprogram/packageTool/review-plan/review-plan.wxml');
[
  'hero', 'insight', 'metrics', 'bars',                     // 数据洞察
  'goal-card', 'overview-card', 'pri-card', 'plan-card',    // 主体卡
  'timeline', 'stage-dot',                                  // timeline 风格
  'risk-card', 'tips-card', 'cta-card', 'loading-spin'      // 风险/建议/CTA/加载
].forEach(token => {
  assert.ok(planWxml.includes(token), `review-plan.wxml 应有 ${token} 元素`);
});

// ⑤ method 入口卡：替代了原内嵌 AI 详情区块
const methodWxml = read('miniprogram/packageTool/method/method.wxml');
assert.ok(/ai-entry/.test(methodWxml),
  'method 应有 ai-entry 入口卡');
assert.ok(/bindtap="goReviewPlan"/.test(methodWxml),
  'method 入口卡应绑定 goReviewPlan');
assert.ok(!/ai-overview|ai-sec|onGenAI/.test(methodWxml),
  'method.wxml 不应再有内嵌 AI 展示区/生成按钮（已搬到 review-plan）');

// ⑥ 后端：新字段（goal/stages/risks）输出 + sanitizeStages（拆分后在 text-ops.js）
const cloud = read('cloudfunctions/aiAnalyzeWrong/index.js') + '\n' + read('cloudfunctions/aiAnalyzeWrong/text-ops.js');
assert.ok(/goal: cleanString\(parsed\.goal/.test(cloud),
  'handleReviewPlan 应返回 goal');
assert.ok(/stages,/.test(cloud) && /function sanitizeStages/.test(cloud),
  '应有 sanitizeStages 并把 stages 加入返回');
assert.ok(/risks: cleanStringArray\(parsed\.risks/.test(cloud),
  'handleReviewPlan 应返回 risks 数组');

// ⑦ Prompt 显式要求新字段
assert.ok(/stages/.test(cloud) && /goal/.test(cloud) && /risks/.test(cloud),
  'buildReviewSystemPrompt 应要求 AI 输出 goal/stages/risks');

// ⑧ sec-check 把新字段也送审
assert.ok(/parsed\.goal/.test(cloud) && /stagesText/.test(cloud) && /parsed\.risks/.test(cloud),
  'reviewOutputSecCheck 应把 goal/stages/risks 也加入安全检测');

console.log('review-plan page + backend stages ok');
