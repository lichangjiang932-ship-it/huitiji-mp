// 回归（多视角审查 2026-06-04）：
//  ① 性能：analysis / method / settings 导出 这三处全量拉 wrongs 的查询必须做字段投影，
//     不投影会把 aiAnswer/aiExplain/aiSteps/ocrText 等大文本整库拉下（1000~2000 条 × 数十 KB）。
//  ② 一致性：streak.recordPractice 的 kill50/kill100 徽章必须走 _enqueueUnlockToast 统一队列
//     （与 unlock/dailyCheckin 同口径），不得再用裸 wx.showToast —— 并发解锁时互相覆盖。
const assert = require('assert');
const fs = require('fs');
const path = require('path');
function read(p) { return fs.readFileSync(path.join(__dirname, '../..', p), 'utf8'); }

// ① 字段投影
// 2026-09（P1-10）：三统计页（analysis/method/review-plan）的字段集与拉取逻辑统一收敛到
// utils/stat-cache.js（共享 30s TTL 缓存）。断言改在共享工具上：投影完整、无大字段；
// 页面必须经 getWrongsStats 拉取（不再各自裸 getAll / 本地维护字段集）。
const statCache = read('miniprogram/utils/stat-cache.js');
const analysis = read('miniprogram/packageTool/analysis/analysis.js');
const method = read('miniprogram/packageTool/method/method.js');
const settings = read('miniprogram/packageMore/settings/settings.js');

// stat-cache.STATS_FIELDS：定义完整且不含大文本字段
const m0 = statCache.match(/STATS_FIELDS\s*=\s*\{([\s\S]*?)\}/);
assert.ok(m0, 'stat-cache 应定义 STATS_FIELDS');
// 大字段绝不允许混进投影
for (const big of ['aiExplain', 'aiSteps', 'aiPlan', 'ocrText']) {
  assert.ok(!new RegExp('\\b' + big + '\\b').test(m0[1]),
    `stat-cache 的 STATS_FIELDS 不应包含大字段 ${big}`);
}
// Mastery.labelOf 所需因子 + 年级/学科过滤必须齐全（缺了会让统计静默退化）
for (const need of ['practiced', 'lastCorrect', 'errorType', 'difficulty', 'nextReviewAt', 'subject', 'grade']) {
  assert.ok(new RegExp('\\b' + need + '\\b').test(m0[1]),
    `stat-cache 的 STATS_FIELDS 缺少 ${need}`);
}
// 页面必须经共享工具拉取（review-plan / analysis / method 三处）
for (const [name, src] of [
  ['analysis.js', analysis],
  ['method.js', method],
  ['review-plan.js', read('miniprogram/packageTool/review-plan/review-plan.js')]
]) {
  assert.ok(/getWrongsStats/.test(src), `${name} 应经 getWrongsStats 拉取统计明细`);
}
// settings 导出仍是独立投影（EXPORT_FIELDS，需保留 aiAnswer 用于导出文本）
const m1 = settings.match(/EXPORT_FIELDS\s*=\s*\{([\s\S]*?)\}/);
assert.ok(m1, 'settings.js(export) 应定义 EXPORT_FIELDS');
for (const big of ['aiExplain', 'aiSteps', 'aiPlan', 'ocrText']) {
  assert.ok(!new RegExp('\\b' + big + '\\b').test(m1[1]),
    `settings EXPORT_FIELDS 不应包含大字段 ${big}`);
}
for (const need of ['practiced', 'lastCorrect', 'errorType', 'difficulty', 'nextReviewAt']) {
  assert.ok(new RegExp('\\b' + need + '\\b').test(m1[1]),
    `settings EXPORT_FIELDS 缺少熟练度因子 ${need}`);
}

// ② recordPractice 统一 toast 队列
const streak = read('miniprogram/utils/streak.js');
const rp = streak.match(/function recordPractice\(\)\s*\{([\s\S]*?)\n\}/);
assert.ok(rp, '应能取到 recordPractice 函数体');
assert.ok(!/wx\.showToast/.test(rp[1]),
  'recordPractice 不应再裸调 wx.showToast（并发解锁会互相覆盖）');
assert.ok(/_enqueueUnlockToast\(BADGES\.kill50\.name\)/.test(rp[1]) &&
          /_enqueueUnlockToast\(BADGES\.kill100\.name\)/.test(rp[1]),
  'kill50/kill100 应走 _enqueueUnlockToast 统一队列');

console.log('stats-fields-projection + recordPractice toast ok');
