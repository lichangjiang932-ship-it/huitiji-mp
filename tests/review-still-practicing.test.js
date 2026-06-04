// 回归：P0 ——「还要练」绝不能被当成一次成功复习。
// 历史 bug：markWrong 与「会了」共用排期逻辑，无条件 practiced+1 并拉长间隔，
// 导致点一次「还要练」复习间隔从 1 天变 3 天（题更晚出现）、掌握度虚增，
// 连点 5 次还误解锁「完全掌握」徽章 —— 与教程承诺（降低熟练度并缩短间隔）相反。
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const RS = require('../miniprogram/utils/review-scheduler.js');

const DAY = 86400000;
const base = {
  practiced: 2,
  mastery: 60,
  errorType: 'concept',
  difficulty: 3,
  nextReviewAt: new Date(Date.now() + 7 * DAY).toISOString(),
  lastCorrect: true,
};

// —— 「还要练」(correct=false)：不推进练习次数 + 间隔档重置到最近(明天) ——
const wrong = RS.refreshReviewPlan(base, false);
assert.strictEqual(wrong.practiced, 2, '还要练不应推进练习次数（原为 2）');
assert.strictEqual(wrong.reviewIntervalIndex, 0, '还要练应把间隔档重置到最近(0)');
const wrongDays = (new Date(wrong.nextReviewAt) - Date.now()) / DAY;
assert.ok(wrongDays > 0.5 && wrongDays < 1.5,
  `还要练应排到约 1 天后(明天)，实际 ${wrongDays.toFixed(2)} 天`);

// —— 「会了」(correct=true)：练习次数 +1 + 推进间隔 ——
const right = RS.refreshReviewPlan(base, true);
assert.strictEqual(right.practiced, 3, '会了应练习次数 +1（2→3）');
assert.strictEqual(right.reviewIntervalIndex, 3, '会了应推进间隔档 min(3,4)=3');
const rightDays = (new Date(right.nextReviewAt) - Date.now()) / DAY;
assert.ok(rightDays > 10 && rightDays < 20,
  `会了(练 3 次)应排到约 15 天后，实际 ${rightDays.toFixed(2)} 天`);

// —— 向后兼容：不传 correct 默认按「会了」（旧调用语义不变）——
assert.strictEqual(RS.refreshReviewPlan(base).practiced, 3, '不传 correct 默认 +1，兼容旧调用');

// —— 连点 5 次「还要练」：practiced 必须仍为 0，杜绝误解锁「完全掌握」——
let it = { practiced: 0 };
for (let i = 0; i < 5; i++) it = { ...it, ...RS.refreshReviewPlan(it, false) };
assert.strictEqual(it.practiced, 0, '连点 5 次还要练 practiced 必须仍为 0（否则误触完全掌握徽章）');

// —— detail.js：把 correct 透传给排期器，且徽章解锁加 correct 守卫 ——
const detail = fs.readFileSync(path.join(__dirname, '..', 'miniprogram/pages/detail/detail.js'), 'utf8');
assert.ok(/refreshReviewPlan\(item,\s*correct\)/.test(detail),
  '_recordPractice 应把 correct 透传给 refreshReviewPlan');
assert.ok(/if \(correct && review\.practiced >= 5\) Streak\.recordMastered\(\)/.test(detail),
  '完全掌握徽章应加 correct 守卫（还要练不解锁）');

console.log('review still-practicing ok');
