// tests/search-cursor-pagination.test.js
// 行为测试：searchWrongs 游标分页 + listMine 索引计数兜底。
// 两个性能问题：
//   1. searchWrongs 用 skip((page-1)*size) 深分页，而正则 OR 走不了索引 →
//      翻到第 50 页要扫 1000 条候选。改成 createdAt < cursor 的游标分页，O(size)。
//   2. listMine 的 aggregate 兜底原来循环拉最多 5 万条文档到内存做聚合（几十 MB +
//      50 次串行 RPC，首页每次进都跑）。改成两次 count() 走索引。
const assert = require('assert');
const Module = require('module');
const path = require('path');

const SW = path.join(__dirname, '..', 'cloudfunctions', 'searchWrongs', 'index.js');
const LM = path.join(__dirname, '..', 'cloudfunctions', 'listMine', 'index.js');

function patchRequire(stubMap) {
  const original = Module.prototype.require;
  Module.prototype.require = function (id) {
    if (Object.prototype.hasOwnProperty.call(stubMap, id)) return stubMap[id];
    return original.apply(this, arguments);
  };
  return () => { Module.prototype.require = original; };
}

const CMD = {
  and: (a) => ({ __op: 'and', a }),
  or: (a) => ({ __op: 'or', a }),
  lt: (v) => ({ __op: 'lt', v }),
  gt: (v) => ({ __op: 'gt', v }),
  eq: (v) => ({ __op: 'eq', v }),
  exists: (v) => ({ __op: 'exists', v }),
  neq: (v) => ({ __op: 'neq', v })
};

function loadSearch(docs) {
  const calls = { skip: [], where: [], limit: [] };
  const db = {
    command: CMD,
    RegExp: (o) => ({ __re: o.regexp, options: o.options }),
    serverDate: () => new Date(),
    collection() {
      const chain = {
        where(w) { calls.where.push(w); return chain; },
        orderBy() { return chain; },
        skip(n) { calls.skip.push(n); chain._skip = n; return chain; },
        limit(n) { calls.limit.push(n); chain._limit = n; return chain; },
        get() {
          // 按 where 里的 createdAt<cursor 条件过滤，模拟游标语义
          let rows = docs.slice();
          const flat = [];
          const walk = (c) => {
            if (!c) return;
            if (c.__op === 'and' || c.__op === 'or') return c.a.forEach(walk);
            flat.push(c);
          };
          calls.where.forEach(walk);
          const cur = flat.find(c => c.createdAt && c.createdAt.__op === 'lt');
          if (cur) rows = rows.filter(d => d.createdAt < cur.createdAt.v);
          if (chain._skip) rows = rows.slice(chain._skip);
          return Promise.resolve({ data: rows.slice(0, chain._limit) });
        },
        count: () => Promise.resolve({ total: docs.length }),
        add: () => Promise.resolve({}),
        doc: () => ({ get: () => Promise.resolve({ data: null }), update: () => Promise.resolve({}) })
      };
      return chain;
    }
  };
  const restore = patchRequire({
    'wx-server-sdk': {
      DYNAMIC_CURRENT_ENV: 'test', init() {},
      getWXContext() { return { OPENID: 'oA' }; }, database() { return db; }
    },
    './_shared/rate-limit': { allow: async () => true },
    './_shared/vip-gate': { requireVipOrTrial: async () => null }
  });
  delete require.cache[require.resolve(SW)];
  const mod = require(SW);
  restore();
  // vip-gate 是在 main 内部 require 的（不是模块顶层），patchRequire 早就还原了，
  // 所以改用 require.cache 直接替换它的导出，让门禁在测试里恒放行。
  const gatePath = require.resolve(path.join(
    __dirname, '..', 'cloudfunctions', 'searchWrongs', '_shared', 'vip-gate.js'));
  require.cache[gatePath] = {
    id: gatePath, filename: gatePath, loaded: true, exports: { requireVipOrTrial: async () => null }
  };
  return { mod, calls };
}

const mkDocs = (n) => Array.from({ length: n }, (_x, i) => ({
  _id: 'w' + i,
  _openid: 'oA',
  title: '三角函数 ' + i,
  // createdAt 递减，与 orderBy('createdAt','desc') 一致
  createdAt: new Date(2026, 0, 1, 0, 0, n - i).toISOString()
}));

async function testCursorAvoidsSkip() {
  const docs = mkDocs(50);
  const { mod, calls } = loadSearch(docs);
  const p1 = await mod.main({ q: '三角', size: 10 });
  assert.strictEqual(p1.ok, true, JSON.stringify(p1));
  assert.strictEqual(p1.list.length, 10);
  assert.strictEqual(p1.hasMore, true);
  assert.ok(p1.nextCursor, '有下一页时必须返回 nextCursor');
  assert.strictEqual(calls.skip.length, 0, '首页不该 skip');
  assert.strictEqual(calls.limit[0], 11, '应取 size+1 推断 hasMore，避免额外 count()');

  // 用游标翻第二页：不得再产生 skip
  const { mod: mod2, calls: calls2 } = loadSearch(docs);
  const p2 = await mod2.main({ q: '三角', size: 10, cursor: p1.nextCursor });
  assert.strictEqual(calls2.skip.length, 0, '游标分页不得退回 skip 深分页');
  assert.strictEqual(p2.list.length, 10);
  assert.strictEqual(p2.list[0]._id, 'w10', '第二页应严格接在第一页之后，不重不漏');
  assert.notStrictEqual(p2.nextCursor, p1.nextCursor, '游标必须推进，否则会死循环翻同一页');
}

async function testCursorTakesPrecedenceOverPage() {
  const docs = mkDocs(50);
  const { mod, calls } = loadSearch(docs);
  await mod.main({ q: '三角', size: 10, page: 5, cursor: docs[9].createdAt });
  assert.strictEqual(calls.skip.length, 0, '同时传 page 与 cursor 时以 cursor 为准，绝不 skip');
}

async function testLegacyPageStillWorks() {
  // 老客户端还在传 page，不能直接失效
  const docs = mkDocs(50);
  const { mod, calls } = loadSearch(docs);
  const r = await mod.main({ q: '三角', size: 10, page: 3 });
  assert.strictEqual(r.ok, true);
  assert.strictEqual(calls.skip[0], 20, '老客户端 page 语义保留');
  assert.strictEqual(r.list[0]._id, 'w20');
}

async function testLastPageHasNoCursor() {
  const docs = mkDocs(5);
  const { mod } = loadSearch(docs);
  const r = await mod.main({ q: '三角', size: 10 });
  assert.strictEqual(r.hasMore, false);
  assert.strictEqual(r.nextCursor, '', '没有下一页时不得给游标');
}

async function testShortKeywordRejected() {
  const { mod } = loadSearch(mkDocs(5));
  const r = await mod.main({ q: '三', size: 10 });
  assert.strictEqual(r.ok, false);
  assert.strictEqual(r.code, 'keyword_too_short', '单字关键词会退化成全表正则扫描，必须拒');
}

// ---- listMine：aggregate 挂掉时走 count()，不得再拉全量文档 ----
async function testListMineCountFallback() {
  const stats = { gets: 0, counts: 0, aggregate: 0 };
  const db = {
    // listMine 用 db.command.aggregate 里的 $sum/$cond 构建聚合表达式
    command: Object.assign({}, CMD, {
      aggregate: { sum: (v) => ({ $sum: v }), cond: (v) => ({ $cond: v }), eq: (v) => ({ $eq: v }) }
    }),
    serverDate: () => new Date(),
    collection() {
      const chain = {
        where() { return chain; },
        orderBy() { return chain; },
        field() { return chain; },
        skip() { return chain; },
        limit() { return chain; },
        get() { stats.gets++; return Promise.resolve({ data: [] }); },
        count() { stats.counts++; return Promise.resolve({ total: 7 }); },
        aggregate() {
          stats.aggregate++;
          const agg = {
            match: () => agg,
            group: () => agg,
            end: () => Promise.reject(new Error('aggregate not available'))
          };
          return agg;
        },
        doc: () => ({ get: () => Promise.resolve({ data: null }), update: () => Promise.resolve({}) }),
        add: () => Promise.resolve({})
      };
      return chain;
    }
  };
  const restore = patchRequire({
    'wx-server-sdk': {
      DYNAMIC_CURRENT_ENV: 'test', init() {},
      getWXContext() { return { OPENID: 'oA' }; }, database() { return db; }
    },
    './_shared/rate-limit': { allow: async () => true },
    './_shared/vip-gate': { requireVipOrTrial: async () => null }
  });
  delete require.cache[require.resolve(LM)];
  const mod = require(LM);
  restore();

  const r = await mod.main({});
  assert.strictEqual(r.ok, true);
  assert.strictEqual(stats.aggregate, 1, '应优先走 aggregate');
  assert.ok(stats.counts >= 2, 'aggregate 不可用时应退回两次索引 count()');
  // 7 practiced / 7 correct（stub 两次 count 都返 7）→ 100%
  assert.strictEqual(r.stats.accuracy, 100, 'count 兜底应算出与 aggregate 一致的正确率');
  assert.strictEqual(r.stats.practiced, 7);
  assert.strictEqual(r.partial, false, 'count 兜底成功就不算降级数据');
  assert.strictEqual(stats.gets, 0, '兜底不得再拉取任何文档（原来循环拉 5 万条）');
}

(async () => {
  await testCursorAvoidsSkip();
  await testCursorTakesPrecedenceOverPage();
  await testLegacyPageStillWorks();
  await testLastPageHasNoCursor();
  await testShortKeywordRejected();
  await testListMineCountFallback();
  console.log('search cursor pagination + listMine count ok');
})().catch(e => { console.error(e); process.exit(1); });
