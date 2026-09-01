// tests/del-wrong-cleans-paper-refs.test.js
// P0: 删错题必须同步清理 papers.wrongIds 悬空引用，否则 generatePaper 用 _.in() lookup
// 会静默丢失被删 id，用户拿到的 PDF 比组卷时少题。
// 断言：被删 id 从所有引用它的 paper 的 wrongIds 中 pull、count 同步 -1、标 staleVersion。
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
  or: (queries) => ({ __op: 'or', queries }),
};

function matches(doc, query) {
  if (query && query.__op === 'or') return query.queries.some(q => matches(doc, q));
  for (const k in query) {
    const q = query[k];
    if (q && q.__op === 'in') { if (!q.arr.includes(doc[k])) return false; }
    else if (q && q.__op === 'gte') { if (!(doc[k] >= q.v)) return false; }
    else if (q && q.__op === 'gt') { if (!(doc[k] > q.v)) return false; }
    else if (q && q.__op === 'lt') { if (!(doc[k] < q.v)) return false; }
    else if (Array.isArray(doc[k])) { if (!doc[k].includes(q)) return false; } // array-contains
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
    const c = {
      field: () => c,
      get: () => Promise.resolve({ data: Object.values(state[name] || {}).filter(d => matches(d, query || {})) }),
      count: () => Promise.resolve({ total: Object.values(state[name] || {}).filter(d => matches(d, query || {})).length }),
      update: ({ data }) => {
        let updated = 0;
        state[name] = state[name] || {};
        Object.keys(state[name]).forEach(id => {
          if (matches(state[name][id], query || {})) { state[name][id] = applyPatch(state[name][id], data); updated++; }
        });
        return Promise.resolve({ stats: { updated } });
      },
      remove: () => {
        let removed = 0;
        state[name] = state[name] || {};
        Object.keys(state[name]).forEach(id => {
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
            get: () => Promise.resolve({ data: (state[name] || {})[id] || null }),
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

async function loadDelWrong(state) {
  const db = makeDb(state);
  const deletedFiles = [];
  const cloudStub = {
    DYNAMIC_CURRENT_ENV: 'test',
    init() {},
    getWXContext() { return { OPENID: 'oTEST' }; },
    database() { return db; },
    deleteFile: async ({ fileList }) => {
      deletedFiles.push(...fileList);
      return { fileList: fileList.map(fileID => ({ fileID, status: 0 })) };
    },
  };
  const restore = patchRequire({
    'wx-server-sdk': cloudStub,
    './_shared/account-guard': { guardNotDeleting: async () => null, assertNotDeleting: async () => {} },
  });
  delete require.cache[require.resolve('../cloudfunctions/delWrong/index.js')];
  const fn = require('../cloudfunctions/delWrong/index.js');
  return { fn, restore, deletedFiles };
}

async function testPullsDeletedIdFromPapers() {
  const state = {
    wrongs: {
      w1: { _id: 'w1', _openid: 'oTEST', imageFileID: 'cloud://x/wrongs/oTEST/w1.jpg', bookId: 'b1' },
      w2: { _id: 'w2', _openid: 'oTEST', imageFileID: 'cloud://x/wrongs/oTEST/w2.jpg', bookId: 'b1' },
    },
    papers: {
      p1: { _id: 'p1', _openid: 'oTEST', wrongIds: ['w1', 'w2'], count: 2 },
      p2: { _id: 'p2', _openid: 'oTEST', wrongIds: ['w2'], count: 1 },
    },
    books: { b1: { _id: 'b1', _openid: 'oTEST', count: 2 } },
  };
  const { fn, restore } = await loadDelWrong(state);
  try {
    const r = await fn.main({ id: 'w1' });
    assert.strictEqual(r.ok, true);
    assert.strictEqual(r.removed, 1);
    // p1 引用了 w1 → 必须 pull、count -1、staleVersion
    assert.deepStrictEqual(state.papers.p1.wrongIds, ['w2'], 'w1 should be pulled from p1.wrongIds');
    assert.strictEqual(state.papers.p1.count, 1, 'p1.count should decrement');
    assert.strictEqual(state.papers.p1.staleVersion, true, 'p1 should be marked stale');
    // p2 不引用 w1 → 不变
    assert.deepStrictEqual(state.papers.p2.wrongIds, ['w2'], 'p2 untouched');
    assert.strictEqual(state.papers.p2.staleVersion, undefined, 'p2 not marked stale');
    // book.count 原子 -1
    assert.strictEqual(state.books.b1.count, 1, 'book count should decrement atomically');
    assert.strictEqual(state.wrongs.w1, undefined, 'wrong doc removed');
  } finally { restore(); }
}

async function testBatchDeleteCleansAllRefs() {
  const state = {
    wrongs: {
      w1: { _id: 'w1', _openid: 'oTEST', bookId: 'b1' },
      w2: { _id: 'w2', _openid: 'oTEST', bookId: 'b1' },
    },
    papers: {
      p1: { _id: 'p1', _openid: 'oTEST', wrongIds: ['w1', 'w2', 'w3'], count: 3 },
    },
    books: { b1: { _id: 'b1', _openid: 'oTEST', count: 2 } },
  };
  const { fn, restore } = await loadDelWrong(state);
  try {
    const r = await fn.main({ ids: ['w1', 'w2'] });
    assert.strictEqual(r.removed, 2);
    assert.deepStrictEqual(state.papers.p1.wrongIds, ['w3'], 'both deleted ids pulled');
    assert.strictEqual(state.papers.p1.count, 1, 'count decremented twice');
    assert.strictEqual(state.books.b1.count, 0, 'book count back to 0');
  } finally { restore(); }
}

async function testSharedAndForeignFilesAreNeverDeleted() {
  const shared = 'cloud://x/wrongs/oTEST/page.jpg';
  const foreign = 'cloud://x/wrongs/oOTHER/private.jpg';
  const state = {
    wrongs: {
      w1: { _id: 'w1', _openid: 'oTEST', imageFileID: shared },
      w2: { _id: 'w2', _openid: 'oTEST', imageFileID: shared },
      w3: { _id: 'w3', _openid: 'oTEST', imageFileID: foreign }
    },
    papers: {}, books: {}
  };
  const { fn, restore, deletedFiles } = await loadDelWrong(state);
  try {
    const r1 = await fn.main({ id: 'w1' });
    assert.strictEqual(r1.ok, true);
    assert.ok(state.wrongs.w2, 'sharing sibling should remain');
    assert.ok(!deletedFiles.includes(shared), 'file still referenced by sibling must not be deleted');

    const r2 = await fn.main({ id: 'w3' });
    assert.strictEqual(r2.ok, true);
    assert.ok(!deletedFiles.includes(foreign), 'polluted foreign fileID must never reach deleteFile');
  } finally { restore(); }
}

(async () => {
  await testPullsDeletedIdFromPapers();
  await testBatchDeleteCleansAllRefs();
  await testSharedAndForeignFilesAreNeverDeleted();
  console.log('del-wrong-cleans-paper-refs ok');
})().catch(e => { console.error(e); process.exit(1); });
