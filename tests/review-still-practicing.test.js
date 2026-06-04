// Regression: "还要练" is not a successful review and must not advance mastery.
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

const retry = RS.refreshReviewPlan(base, false);
assert.strictEqual(retry.practiced, base.practiced,
  '还要练不应推进练习次数');
assert.strictEqual(retry.reviewIntervalIndex, 0,
  '还要练应重置为最近复习档');
assert.ok(retry.nextReviewAt, '还要练仍应安排下次复习');
const retryDays = (new Date(retry.nextReviewAt) - Date.now()) / DAY;
assert.ok(retryDays > 0.5 && retryDays < 1.5,
  `还要练应排到约 1 天后，实际 ${retryDays.toFixed(2)} 天`);

const learned = RS.refreshReviewPlan(base, true);
assert.strictEqual(learned.practiced, base.practiced + 1,
  '会了应推进练习次数');

let repeated = { practiced: 0 };
for (let i = 0; i < 5; i++) {
  repeated = { ...repeated, ...RS.refreshReviewPlan(repeated, false) };
}
assert.strictEqual(repeated.practiced, 0,
  '连续点击还要练不能误解锁完全掌握');

const detail = fs.readFileSync(
  path.join(__dirname, '..', 'miniprogram/pages/detail/detail.js'),
  'utf8'
);
assert.ok(/refreshReviewPlan\(item,\s*correct\)/.test(detail),
  'detail 应把 correct 传给复习调度器');
assert.ok(/if \(correct && review\.practiced >= 5\) Streak\.recordMastered\(\)/.test(detail),
  '完全掌握徽章只应在会了时解锁');

console.log('review still-practicing ok');
