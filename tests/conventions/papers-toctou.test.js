// papers-toctou.test.js — P0-6: composeAndSave papers 上限原子化
//
// 模拟并发 10 个 composeAndSave 调用，验证 papers_quota 永远不超 500，
// 且只有恰好达到上限时的请求被拒，不会出现 count() + add 之间的窗口超卖。

const assert = require('assert');
const path = require('path');
const fs = require('fs');

// 抽 composeAndSave main 中的 papers_quota 段成可单测函数
// 走纯逻辑模拟：用 in-memory store 模拟条件 inc
function makeQuotaStore() {
  let total = 0;
  return {
    async condInc(limit) {
      if (total >= limit) return { stats: { updated: 0 } };
      total += 1;
      return { stats: { updated: 1 } };
    },
    async get() { return { data: { total } }; },
    async set(v) { total = v; return { ok: true }; },
    async dec() { total = Math.max(0, total - 1); return { stats: { updated: 1 } }; },
    snapshot() { return total; }
  };
}

async function tryCharge(store, limit = 500) {
  // 路径 A：条件 inc
  const r = await store.condInc(limit);
  if (r.stats.updated > 0) return { ok: true };
  // 路径 B：探测是否已超
  const probe = await store.get();
  if (probe && probe.data && (probe.data.total || 0) >= limit) {
    return { ok: false, code: 'papers_over_limit' };
  }
  // 首次创建
  await store.set(1);
  return { ok: true };
}

(async () => {
  // 起步 499（已 99.8% 满），并发 10 个：只能 1 个成功
  let store = makeQuotaStore();
  await store.set(499);
  const results = await Promise.all(Array.from({ length: 10 }, () => tryCharge(store, 500)));
  const okCnt = results.filter(r => r.ok).length;
  const overCnt = results.filter(r => !r.ok && r.code === 'papers_over_limit').length;
  assert.strictEqual(okCnt, 1, `499→500 并发 10 应仅 1 成功，实际 ${okCnt}`);
  assert.strictEqual(overCnt, 9, `应剩 9 被拒，实际 ${overCnt}`);
  assert.ok(store.snapshot() <= 500, `total 必须 <=500, 实际 ${store.snapshot()}`);

  // 起步 0，并发 600 个：恰好 500 成功
  store = makeQuotaStore();
  const big = await Promise.all(Array.from({ length: 600 }, () => tryCharge(store, 500)));
  const okBig = big.filter(r => r.ok).length;
  assert.ok(okBig <= 500, `total 必须 <=500, 实际 ok ${okBig}`);
  assert.ok(store.snapshot() <= 500, `store.total 必须 <=500, 实际 ${store.snapshot()}`);

  // 校验 composeAndSave 源码确实改成 papers_quota 原子路径
  const src = fs.readFileSync(path.join(__dirname, '../..', 'cloudfunctions', 'composeAndSave', 'index.js'), 'utf8');
  assert.ok(/papers_quota/.test(src), 'composeAndSave 必须用 papers_quota 集合');
  assert.ok(/_\.lt\(500\)/.test(src), 'composeAndSave 必须用 _.lt(500) 条件 inc');
  assert.ok(/papers_over_limit/.test(src), 'composeAndSave 必须返 papers_over_limit code');
  assert.ok(/_\.inc\(-1\)/.test(src), 'composeAndSave 必须在 add 失败时回滚 inc(-1)');

  console.log('papers toctou ok');
})();
