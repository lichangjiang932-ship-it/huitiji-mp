// 熟练度（掌握度）单一口径回归测试
// 锁定：detail / analysis / method / review-scheduler 都走 utils/mastery.js，
// 避免历史上「5 档数字 vs 6 档文字、且只看练习次数」的分裂再次出现。
const assert = require('assert');
const fs = require('fs');
const path = require('path');
function read(p) { return fs.readFileSync(path.join(__dirname, '..', p), 'utf8'); }

const M = require('../miniprogram/utils/mastery.js');

// —— 6 档标签 & 顺序 ——
assert.deepStrictEqual(
  M.MASTERY_LABELS,
  ['完全不懂', '略懂', '基本懂', '完全懂', '举一反三', '信手拈来'],
  '6 档标签与顺序固定（由弱到强）');
assert.deepStrictEqual(M.WEAK_LABELS, ['完全不懂', '略懂'], '弱项 = 前两档');
assert.strictEqual(M.TIERS.length, 6, '应有 6 个 tier（含颜色）');
M.TIERS.forEach(t => assert.ok(/^#[0-9a-fA-F]{6}$/.test(t.color), `tier ${t.label} 需有色值`));

// —— 练习次数阶梯：practiced N（无惩罚）→ 第 N 档 ——
const ladder = [
  [0, '完全不懂'], [1, '略懂'], [2, '基本懂'],
  [3, '完全懂'], [4, '举一反三'], [5, '信手拈来'],
];
ladder.forEach(([p, label]) => {
  assert.strictEqual(M.labelOf({ practiced: p, lastCorrect: true }), label,
    `练习 ${p} 次（无惩罚）应为「${label}」`);
});

// —— 关键改进：错因/难度真正参与分档（旧实现只数练习次数会误判为「完全懂」）——
assert.strictEqual(
  M.labelOf({ practiced: 3, errorType: 'concept', difficulty: 5, lastCorrect: true }),
  '基本懂',
  '练 3 次但概念不清+高难，应被惩罚拉到「基本懂」而非「完全懂」');

// —— 修正①：从未练习一律「完全不懂」 ——
assert.strictEqual(M.labelOf({ practiced: 0, difficulty: 1 }), '完全不懂',
  'practiced=0 一律完全不懂');

// —— 修正②：练 ≥2 次但最近一次仍错 → 上限「基本懂」 ——
assert.strictEqual(M.labelOf({ practiced: 4, lastCorrect: false }), '基本懂',
  '练多次但最近仍错，封顶基本懂，避免虚高');

// —— 逾期惩罚把熟练度拉低 ——
const overdue = M.tierOf({
  practiced: 2, lastCorrect: true,
  nextReviewAt: new Date(Date.now() - 20 * 86400000).toISOString(),
});
assert.ok(overdue.score < 60, '逾期 20 天应低于练 2 次的基准分 60');

// —— review-scheduler 委托到 mastery（不再自带 5 档标签）——
const rs = read('miniprogram/utils/review-scheduler.js');
assert.ok(/require\(['"]\.\/mastery\.js['"]\)/.test(rs),
  'review-scheduler 应 require mastery.js');
assert.ok(!/return \{ label: '已掌握'/.test(rs),
  'review-scheduler 不应再内嵌旧 5 档（已掌握/较熟练…）标签');
const RS = require('../miniprogram/utils/review-scheduler.js');
assert.ok(M.MASTERY_LABELS.includes(RS.getMasteryLabel(90).label),
  'review-scheduler.getMasteryLabel 应返回统一 6 档之一');

// —— analysis / method 不再各自维护 6 档数组，统一引用 mastery ——
const ana = read('miniprogram/packageTool/analysis/analysis.js');
assert.ok(/require\(['"]\.\.\/\.\.\/utils\/mastery\.js['"]\)/.test(ana),
  'analysis 应引用 mastery.js');
assert.ok(!/\['完全不懂'\s*,\s*'略懂'/.test(ana),
  'analysis 不应再硬编码 6 档数组');
const method = read('miniprogram/packageTool/method/method.js');
assert.ok(/require\(['"]\.\.\/\.\.\/utils\/mastery\.js['"]\)/.test(method),
  'method 应引用 mastery.js');
assert.ok(!/function masteryOf/.test(method),
  'method 不应再自带 masteryOf（改用 mastery.labelOf）');

// —— detail 用 mastery 档位，且练习反馈无 emoji（与全站去 emoji 一致）——
const detail = read('miniprogram/pages/detail/detail.js');
assert.ok(/require\(['"]\.\.\/\.\.\/utils\/mastery\.js['"]\)/.test(detail),
  'detail 应引用 mastery.js');
assert.ok(!/🎉|💪|🔄/.test(detail), 'detail 练习反馈 toast 不应再含 emoji');

console.log('mastery unify ok');
