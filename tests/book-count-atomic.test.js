// tests/book-count-atomic.test.js
// P0: book.count 必须原子维护。
//   - addWrong 成功后给所属本子 +1（原来完全不维护 → 只 add 的本子永远显示 0）
//   - delWrong 删题后 -1
//   - 边界：count 不能为负（guard + 从源头重算自愈）
// 本测试聚焦其他行为，关掉全功能 VIP 门禁（vip-gate 急停开关），fake db 无 users 档案
process.env.VIP_GATE_DISABLED = '1';
const assert = require('assert');
const Module = require('module');

function patchRequire(stubMap) {
  const original = Module.prototype.require;
  Module.prototype.require = function (id) {
    if (Object.prototype.hasOwnProperty.call(stubMap, id)) return stubMap[id];
    return original.apply(this, arguments);
  };
  return () => { Module.prototype.require = original; };
}

const command = {
  inc: (n) => ({ __op: 'inc', n }),
  in: (arr) => ({ __op: 'in', arr }),
  pull: (v) => ({ __op: 'pull', v }),
  gte: (v) => ({ __op: 'gte', v }),
  gt: (v) => ({ __op: 'gt', v }),
  lt: (v) => ({ __op: 'lt', v }),
};

function matches(doc, query) {
  for (const k in query) {
    const q = query[k];
    if (q && q.__op === 'in') { if (!q.arr.includes(doc[k])) return false; }
    else if (q && q.__op === 'gte') { if (!(doc[k] >= q.v)) return false; }
    else if (q && q.__op === 'gt') { if (!(doc[k] > q.v)) return false; }
    else if (q && q.__op === 'lt') { if (!(doc[k] < q.v)) return false; }
    else if (Array.isArray(doc[k])) { if (!doc[k].includes(q)) return false; }
    else if (doc[k] !== q) return false;
  }
  return true;
}

function applyPatch(doc, data) {
  const out = { ...doc };
  for (const k in data) {
    const v = data[k];
    if (v && v.__op === 'inc') out[k] = (out[k] || 0) + v.n;
    else if (v && v.__op === 'pull') out[k] = (Array.isArray(out[k]) ? out[k] : []).filter(x => x !== v.v);
    else out[k] = v;
  }
  return out;
}

function makeDb(state) {
  function chainFor(name, query) {
    const sel = () => Object.values(state[name] || {}).filter(d => matches(d, query || {}));
    const c = {
      field: () => c,
      get: () => Promise.resolve({ data: sel() }),
      count: () => Promise.resolve({ total: sel().length }),
      update: ({ data }) => {
        let updated = 0;
        Object.keys(state[name] || {}).forEach(id => {
          if (matches(state[name][id], query || {})) { state[name][id] = applyPatch(state[name][id], data); updated++; }
        });
        return Promise.resolve({ stats: { updated } });
      },
      remove: () => {
        let removed = 0;
        Object.keys(state[name] || {}).forEach(id => {
          if (matches(state[name][id], query || {})) { delete state[name][id]; removed++; }
        });
        return Promise.resolve({ stats: { removed } });
      },
    };
    return c;
  }
  return {
    command,
    serverDate() { return new Date(); },
    collection(name) {
      return {
        doc(id) {
          return {
            get: () => {
              const d = (state[name] || {})[id];
              if (!d) return Promise.reject(new Error('not found'));
              return Promise.resolve({ data: d });
            },
            update: ({ data }) => {
              state[name] = state[name] || {};
              const cur = state[name][id];
              if (!cur) return Promise.resolve({ stats: { updated: 0 } });
              state[name][id] = applyPatch(cur, data);
              return Promise.resolve({ stats: { updated: 1 } });
            },
            where(q) {
              return {
                update: ({ data }) => {
                  const cur = (state[name] || {})[id];
                  if (!cur || !matches(cur, q)) return Promise.resolve({ stats: { updated: 0 } });
                  state[name][id] = applyPatch(cur, data);
                  return Promise.resolve({ stats: { updated: 1 } });
                }
              };
            }
          };
        },
        where(q) { return chainFor(name, q); },
        add: ({ data }) => {
          state[name] = state[name] || {};
          const id = data._id || `${name}_${Object.keys(state[name]).length + 1}`;
          state[name][id] = { _id: id, ...data };
          return Promise.resolve({ _id: id });
        },
      };
    },
  };
}

function makeCloud(state) {
  return {
    DYNAMIC_CURRENT_ENV: 'test',
    init() {},
    getWXContext() { return { OPENID: 'oTEST' }; },
    database() { return makeDb(state); },
    deleteFile: async ({ fileList }) => ({ fileList: fileList.map(fileID => ({ fileID, status: 0 })) }),
  };
}

function loadFn(rel, state, extraStubs) {
  const restore = patchRequire(Object.assign({
    'wx-server-sdk': makeCloud(state),
    './_shared/account-guard': { guardNotDeleting: async () => null, assertNotDeleting: async () => {} },
    './_shared/path-guard': { isOwnedPath: () => true, isOwnedPathStrict: () => true },
  }, extraStubs || {}));
  delete require.cache[require.resolve(rel)];
  const fn = require(rel);
  return { fn, restore };
}

async function testAddWrongIncrements() {
  const state = {
    wrongs: {},
    books: { b1: { _id: 'b1', _openid: 'oTEST', subject: '', count: 0 } },
    rate_limit: {},
  };
  const { fn, restore } = loadFn('../cloudfunctions/addWrong/index.js', state);
  try {
    const r1 = await fn.main({ bookId: 'b1', imageFileID: 'cloud://x/wrongs/oTEST/a.jpg', subject: '语文' });
    assert.strictEqual(r1.ok, true, 'add 1 ok');
    assert.strictEqual(state.books.b1.count, 1, 'book count +1 after first add');
    const r2 = await fn.main({ bookId: 'b1', imageFileID: 'cloud://x/wrongs/oTEST/b.jpg', subject: '语文' });
    assert.strictEqual(r2.ok, true, 'add 2 ok');
    assert.strictEqual(state.books.b1.count, 2, 'book count +1 after second add (atomic, not stuck at 0)');
  } finally { restore(); }
}

async function testDelWrongDecrements() {
  const state = {
    wrongs: {
      w1: { _id: 'w1', _openid: 'oTEST', bookId: 'b1' },
      w2: { _id: 'w2', _openid: 'oTEST', bookId: 'b1' },
    },
    papers: {},
    books: { b1: { _id: 'b1', _openid: 'oTEST', count: 2 } },
  };
  const { fn, restore } = loadFn('../cloudfunctions/delWrong/index.js', state);
  try {
    await fn.main({ id: 'w1' });
    assert.strictEqual(state.books.b1.count, 1, 'book count -1 after delete');
  } finally { restore(); }
}

async function testDelWrongNeverNegative() {
  // 漂移场景：book.count 已经是 0，但仍有一道残留 wrong 指向它。
  // 删该题时 guard gte(1) 失败 → 回退从源头重算 → 结果 0，不为负。
  const state = {
    wrongs: { w1: { _id: 'w1', _openid: 'oTEST', bookId: 'b1' } },
    papers: {},
    books: { b1: { _id: 'b1', _openid: 'oTEST', count: 0 } },
  };
  const { fn, restore } = loadFn('../cloudfunctions/delWrong/index.js', state);
  try {
    await fn.main({ id: 'w1' });
    assert.strictEqual(state.books.b1.count, 0, 'count must clamp to 0, never negative');
  } finally { restore(); }
}

(async () => {
  await testAddWrongIncrements();
  await testDelWrongDecrements();
  await testDelWrongNeverNegative();
  console.log('book-count-atomic ok');
})().catch(e => { console.error(e); process.exit(1); });
