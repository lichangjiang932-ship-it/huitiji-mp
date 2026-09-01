// tests/rate-limit-sliding.test.js
// 行为测试：common/lib/rate-limit.js
// 两个修复点：
//   1. 固定窗口边界可放 2×limit（窗口末打满 + 下窗口初再打满）→ 改滑动窗口（2 个半窗子桶加权）
//   2. db 异常一律 fail-open → 高成本操作（AI / 注销 / 支付）传 { failClosed:true } 时必须拒
const assert = require('assert');
const path = require('path');

const RL = require(path.join(__dirname, '..', 'cloudfunctions', 'common', 'lib', 'rate-limit.js'));

const CMD = { inc: (n) => ({ __op: 'inc', n }), lt: (n) => ({ __op: 'lt', n }) };

// 内存版 rate_limit 集合，按 _id 存桶
function makeDb(store, opts = {}) {
  const fail = opts.fail;
  return {
    command: CMD,
    collection() {
      if (fail) {
        return {
          doc: () => { throw new Error('db down'); },
          where: () => { throw new Error('db down'); },
          add: () => { throw new Error('db down'); }
        };
      }
      return {
        doc: (id) => ({
          get: () => (store[id]
            ? Promise.resolve({ data: store[id] })
            : Promise.reject(new Error('document.get document not exists')))
        }),
        where: (w) => ({
          update: ({ data }) => {
            const doc = store[w._id];
            if (!doc) return Promise.resolve({ stats: { updated: 0 } });
            const lt = w.count && w.count.__op === 'lt' ? w.count.n : Infinity;
            if (!(doc.count < lt)) return Promise.resolve({ stats: { updated: 0 } });
            doc.count += data.count.n;
            doc.exp = data.exp;
            return Promise.resolve({ stats: { updated: 1 } });
          }
        }),
        add: ({ data }) => {
          if (store[data._id]) return Promise.reject(new Error('duplicate _id'));
          store[data._id] = { ...data };
          return Promise.resolve({ _id: data._id });
        }
      };
    }
  };
}

function withNow(ms, fn) {
  const real = Date.now;
  Date.now = () => ms;
  return Promise.resolve().then(fn).finally(() => { Date.now = real; });
}

async function testBasicLimit() {
  const store = {};
  const db = makeDb(store);
  const t = 1000000000000; // 落在某子桶正中，避免加权干扰
  await withNow(t, async () => {
    const results = [];
    for (let i = 0; i < 8; i++) results.push(await RL.allow(db, 'k:oA', 60000, 5));
    assert.deepStrictEqual(results, [true, true, true, true, true, false, false, false],
      '窗口内前 5 次放行，之后拒绝');
  });
}

async function testSlidingWindowBoundary() {
  // 固定窗口的经典漏洞：窗口末打满 limit，跨界后立刻又能打满 limit（共 2×limit）。
  // 滑动窗口下，跨界后上一子桶的计数仍按剩余权重计入，总量应被压回 ~limit。
  const store = {};
  const db = makeDb(store);
  const windowMs = 60000;
  const subMs = windowMs / 2;
  const limit = 10;

  // t1：某子桶刚开始 → 打满 10 次
  const t1 = 2 * subMs * 1000; // 对齐到子桶起点
  let granted1 = 0;
  await withNow(t1, async () => {
    for (let i = 0; i < 20; i++) if (await RL.allow(db, 'k:oA', windowMs, limit)) granted1++;
  });
  assert.strictEqual(granted1, limit, `第一个子桶应正好放行 ${limit} 次，实际 ${granted1}`);

  // t2：刚跨进下一个子桶（上一子桶权重≈1）→ 几乎不应再放行
  let granted2 = 0;
  await withNow(t1 + subMs + 1, async () => {
    for (let i = 0; i < 20; i++) if (await RL.allow(db, 'k:oA', windowMs, limit)) granted2++;
  });
  // 权重取整（Math.floor）会留 0~1 个名额的余量，这是有意的宽松侧误差
  assert.ok(granted2 <= 1, `紧邻边界处几乎不应再放行（固定窗口会放行 ${limit} 次），实际 ${granted2}`);
  assert.ok(granted1 + granted2 <= limit + 1, '跨边界总量必须压在 ~limit，而非 2×limit');

  // t3：上一子桶已过去一半 → 权重 0.5，应恢复约一半额度
  let granted3 = 0;
  await withNow(t1 + subMs + subMs / 2, async () => {
    for (let i = 0; i < 20; i++) if (await RL.allow(db, 'k:oA', windowMs, limit)) granted3++;
  });
  assert.ok(granted3 > 0 && granted3 <= limit / 2 + 1,
    `窗口滑过一半应按权重恢复约一半额度，实际 ${granted3}`);
}

async function testFailOpenByDefault() {
  const db = makeDb({}, { fail: true });
  assert.strictEqual(await RL.allow(db, 'k:oA', 60000, 5), true,
    '默认 fail-open：限频是软保护，db 抖动不该把普通业务挂掉');
}

async function testFailClosedForCostlyOps() {
  // 2026-09 语义变更：failClosed 废弃。db 抖动不再一刀切拒绝（原实现 rate_limit 一次抖动
  // = 全站 AI 报「操作过于频繁」），而是退化到实例内内存限频：单实例内仍然严格限量防连点。
  const db = makeDb({}, { fail: true });
  assert.strictEqual(await RL.allow(db, 'aiAnalyze:oA', 60000, 2, { failClosed: true }), true,
    'db 抖动退化内存限频：窗口内首次放行（不再全站拒绝）');
  assert.strictEqual(await RL.allow(db, 'aiAnalyze:oA', 60000, 2, { failClosed: true }), true);
  assert.strictEqual(await RL.allow(db, 'aiAnalyze:oA', 60000, 2, { failClosed: true }), false,
    '内存兜底限频：同实例超过 limit 后必须拒绝，防连点/防重放仍生效');
  // failClosed:false 传参仍兼容，行为一致（同 key 内存桶继续计数）
  assert.strictEqual(await RL.allow(db, 'aiAnalyze:oA', 60000, 2, { failClosed: false }), false,
    'opts 兼容：不同策略同 key 共享内存桶');
}

async function testMissingArgsAllow() {
  const db = makeDb({});
  assert.strictEqual(await RL.allow(null, 'k:oA', 60000, 5), true, '无 db 时不阻断');
  assert.strictEqual(await RL.allow(db, '', 60000, 5), true);
  assert.strictEqual(await RL.allow(db, 'k:oA', 0, 5), true);
  assert.strictEqual(await RL.allow(db, 'k:oA', 60000, 0), true);
}

async function testKeysAreIndependent() {
  const store = {};
  const db = makeDb(store);
  await withNow(1000000000000, async () => {
    for (let i = 0; i < 5; i++) await RL.allow(db, 'k:oA', 60000, 5);
    assert.strictEqual(await RL.allow(db, 'k:oA', 60000, 5), false, 'oA 已打满');
    assert.strictEqual(await RL.allow(db, 'k:oB', 60000, 5), true, '另一用户额度独立');
    assert.strictEqual(await RL.allow(db, 'other:oA', 60000, 5), true, '另一动作额度独立');
  });
}

async function testExpIsWritten() {
  const store = {};
  const db = makeDb(store);
  const t = 1000000000000;
  await withNow(t, () => RL.allow(db, 'k:oA', 60000, 5));
  const doc = Object.values(store)[0];
  assert.ok(doc.exp > t, '桶必须带 exp 供 TTL 清理，否则 rate_limit 只涨不落');
  assert.strictEqual(doc._openid, 'oA', '应从 key 尾段解析 _openid（注销要按 _openid 清）');
  assert.strictEqual(doc.key, 'k');
}

(async () => {
  await testBasicLimit();
  await testSlidingWindowBoundary();
  await testFailOpenByDefault();
  await testFailClosedForCostlyOps();
  await testMissingArgsAllow();
  await testKeysAreIndependent();
  await testExpIsWritten();
  console.log('rate-limit sliding window ok');
})().catch(e => { console.error(e); process.exit(1); });
