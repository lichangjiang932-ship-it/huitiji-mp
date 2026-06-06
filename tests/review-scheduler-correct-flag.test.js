'use strict';
// 单元 #2 锁：refreshReviewPlan(item, correct) 的契约
const assert = require('assert');
const { refreshReviewPlan } = require('../miniprogram/utils/review-scheduler.js');

(function noArg_actsAsCorrect() {
  const r = refreshReviewPlan({ practiced: 2 });
  assert.strictEqual(r.practiced, 3, '无第二参等同 correct=true，practiced+1');
  assert.ok(r.reviewIntervalIndex >= 0, 'index 推进');
  assert.ok(r.nextReviewAt, '排了下次复习');
})();

(function explicitTrue_actsAsCorrect() {
  const r = refreshReviewPlan({ practiced: 4 }, true);
  assert.strictEqual(r.practiced, 5, 'correct=true → practiced+1');
})();

(function explicitFalse_doesNotAdvancePracticed() {
  const r = refreshReviewPlan({ practiced: 4 }, false);
  assert.strictEqual(r.practiced, 4, 'correct=false → practiced 不推进');
  assert.strictEqual(r.reviewIntervalIndex, 0, 'correct=false → 排到最近一档');
  assert.ok(r.nextReviewAt, '仍然排了下次复习（用 calculateNextReview(0, now)）');
})();

(function falseFromZero_handlesUndefined() {
  const r = refreshReviewPlan({}, false);
  assert.strictEqual(r.practiced, 0, 'practiced 缺省按 0 处理');
  assert.strictEqual(r.reviewIntervalIndex, 0);
})();

console.log('refresh-review-plan correct flag ok');
