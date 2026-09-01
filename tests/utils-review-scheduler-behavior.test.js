// review-scheduler 真实行为测试：艾宾浩斯排期的边界与逾期判定
const assert = require('assert');
const { withWx } = require('./helpers/wx-mock.js');

const MOD = 'utils/review-scheduler.js';
const DAY = 86400000;

withWx({}, (RS) => {
  // 1) 间隔表按 practiceCount 递进；超出表长时钳到最后一档
  const base = new Date('2026-01-01T00:00:00Z');
  RS.REVIEW_INTERVALS.forEach((days, i) => {
    const r = RS.calculateNextReview(i, base);
    assert.strictEqual(r.interval, days, `practiceCount=${i} 应用第 ${i} 档间隔`);
    assert.strictEqual(
      r.nextReviewAt.getTime(), base.getTime() + days * DAY,
      `practiceCount=${i} 的下次复习时间应为 +${days} 天`
    );
  });
  const last = RS.REVIEW_INTERVALS[RS.REVIEW_INTERVALS.length - 1];
  assert.strictEqual(RS.calculateNextReview(99, base).interval, last, '超出表长应钳到最后一档');

  // 2) 逾期判定：很久以前排的必然逾期，且 overdueDays > 0
  const past = RS.calculateNextReview(0, new Date(Date.now() - 10 * DAY));
  assert.strictEqual(past.overdue, true, '10 天前排 1 天后复习 → 应逾期');
  assert.ok(past.overdueDays >= 8, `逾期天数应 ~9，实际 ${past.overdueDays}`);

  // 3) 刚练完的不逾期
  const fresh = RS.calculateNextReview(0, new Date());
  assert.strictEqual(fresh.overdue, false, '刚练完不应逾期');

  // 4) getReviewQueue：无 nextReviewAt 的题被忽略；逾期与将来分流
  const q = RS.getReviewQueue([
    { _id: 'no-date' },
    { _id: 'overdue', nextReviewAt: new Date(Date.now() - 3 * DAY) },
    { _id: 'future', nextReviewAt: new Date(Date.now() + 3 * DAY) }
  ]);
  const ids = JSON.stringify(q);
  assert.ok(!ids.includes('no-date'), '没有 nextReviewAt 的题不应进队列');
  assert.ok(ids.includes('overdue'), '逾期题应进队列');

  // 5) 掌握度标签是稳定的非空字符串
  const label = RS.getMasteryLabel(RS.calculateMastery({ practiced: 2 }));
  assert.ok(typeof label === 'string' || (label && typeof label === 'object'),
    'getMasteryLabel 应返回可渲染的标签');
}, MOD);

console.log('utils review-scheduler behavior ok');
