// tests/move-wrong-atomic.test.js
// H8: moveWrong 用 _.inc(±n) 原子增减 book.count，替换原来的 count()+update（先读后写有竞态）。
// 验证：10 道题分 10 次并发从 b1 移到 b2 → b1.count -10、b2.count +10（增减总和 = ±10）。
const assert = require('assert');
const Module = require('module');
// 本测试验证 moveWrong 原子增减 book.count，与 VIP 门禁无关；缺档建档会走 ensureUser（mock 不支持），
// 故绕过门禁专注测功能（与 book-count-atomic / audit4-cf-defense 同做法）。
process.env.VIP_GATE_DISABLED = '1';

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
};

function matches(doc, query) {
  for (const k in query) {
    const q = query[k];
    if (q && q.__op === 'in') { if (!q.arr.includes(doc[k])) return false; }
    else if (doc[k] !== q) return false;
  }
  return true;
}

function applyPatch(doc, data) {
  const out = { ...doc };
  for (const k in data) {
    const v = data[k];
    if (v && v.__op === 'inc') out[k] = (out[k] || 0) + v.n;
    else out[k] = v;
  }
  return out;
}

function makeDb(state) {
  function chainFor(name, query) {
    const sel = () => Object.values(state[name] || {}).filter(d => matches(d, query || {}));
    const c = {
      field: () => c,
      limit: () => c,
      get: () => Promise.resolve({ data: sel() }),
      count: () => Promise.resolve({ total: sel().length }),
      update: ({ data }) => {
        let updated = 0;
        Object.keys(state[name] || {}).forEach(id => {
          if (matches(state[name][id], query || {})) { state[name][id] = applyPatch(state[name][id], data); updated++; }
        });
        return Promise.resolve({ stats: { updated } });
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
          };
        },
        where(q) { return chainFor(name, q); },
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
  };
}

async function run() {
  const wrongs = {};
  for (let i = 1; i <= 10; i++) {
    wrongs['w' + i] = { _id: 'w' + i, _openid: 'oTEST', bookId: 'b1' };
  }
  const state = {
    wrongs,
    books: {
      b1: { _id: 'b1', _openid: 'oTEST', count: 10 },
      b2: { _id: 'b2', _openid: 'oTEST', count: 0 },
    },
  };
  const restore = patchRequire({
    'wx-server-sdk': makeCloud(state),
    './_shared/account-guard': { guardNotDeleting: async () => null, assertNotDeleting: async () => {} },
    './_shared/rate-limit': { allow: async () => true },
  });
  try {
    delete require.cache[require.resolve('../cloudfunctions/moveWrong/index.js')];
    const moveWrong = require('../cloudfunctions/moveWrong/index.js');

    // 10 次并发 move，每次移一道题 b1 → b2
    const calls = [];
    for (let i = 1; i <= 10; i++) {
      calls.push(moveWrong.main({ ids: ['w' + i], targetBookId: 'b2' }));
    }
    const results = await Promise.all(calls);
    results.forEach((r, i) => assert.strictEqual(r.ok, true, 'move ' + (i + 1) + ' ok'));

    assert.strictEqual(state.books.b1.count, 0, 'b1.count 应从 10 减到 0（-10）');
    assert.strictEqual(state.books.b2.count, 10, 'b2.count 应从 0 加到 10（+10）');
    // 增减总和守恒：b1 减少量 == b2 增加量 == 10
    assert.strictEqual((10 - state.books.b1.count), (state.books.b2.count - 0), '增减总和守恒 = 10');

    // 全部 wrong 已落到 b2
    Object.values(state.wrongs).forEach(w => assert.strictEqual(w.bookId, 'b2', 'wrong 已移到 b2'));
  } finally { restore(); }

  console.log('move-wrong-atomic ok');
}

run().catch(e => { console.error(e); process.exit(1); });
