// tests/bookops-atomic-update.test.js
// bookOps del 先归档错题再删本子，失败保留可重试；rename 仍按 owner 更新。
const assert = require('assert');
const Module = require('module');
// 本测试验证 del/rename 原子更新逻辑，与 VIP 门禁无关；缺档建档会走 ensureUser（mock 不支持），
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

function matches(doc, query) {
  for (const k in query) {
    const q = query[k];
    if (q && q.__op === 'neq') { if (doc[k] === q.v) return false; }
    else if (doc[k] !== q) return false;
  }
  return true;
}

function makeDb(state) {
  const command = { neq: (v) => ({ __op: 'neq', v }), inc: (n) => ({ __op: 'inc', n }) };
  function chainFor(name, query) {
    const sel = () => Object.values(state[name] || {}).filter(d => matches(d, query || {}));
    const c = {
      field: () => c,
      limit: () => c,
      get: () => Promise.resolve({ data: sel() }),
      count: () => Promise.resolve({ total: sel().length }),
      update: ({ data }) => {
        if (name === 'wrongs' && state._failWrongUpdate) return Promise.reject(new Error('cleanup failed'));
        let updated = 0;
        Object.keys(state[name] || {}).forEach(id => {
          if (matches(state[name][id], query || {})) { state[name][id] = { ...state[name][id], ...data }; updated++; }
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
      return { where(q) { return chainFor(name, q); } };
    },
  };
}

function makeCloud(state, openid) {
  return {
    DYNAMIC_CURRENT_ENV: 'test',
    init() {},
    getWXContext() { return { OPENID: openid }; },
    database() { return makeDb(state); },
  };
}

function freshState() {
  return {
    books: {
      mine: { _id: 'mine', _openid: 'oTEST', name: '我的本', subject: '', grade: '', count: 0 },
      other: { _id: 'other', _openid: 'oOTHER', name: '别人的本', subject: '', grade: '', count: 0 },
    },
    wrongs: {},
  };
}

async function load(state, openid) {
  const restore = patchRequire({
    'wx-server-sdk': makeCloud(state, openid),
    './_shared/account-guard': { guardNotDeleting: async () => null, assertNotDeleting: async () => {} },
    './_shared/rate-limit': { allow: async () => true },
    './_shared/grade': { normalizeGradeMeta: (g, t) => ({ grade: g || '', gradeBase: g || '', term: t || '' }) },
  });
  delete require.cache[require.resolve('../cloudfunctions/bookOps/index.js')];
  const bookOps = require('../cloudfunctions/bookOps/index.js');
  return { bookOps, restore };
}

async function run() {
  // --- del 不存在 id → permission_denied
  {
    const state = freshState();
    const { bookOps, restore } = await load(state, 'oTEST');
    try {
      const r = await bookOps.main({ op: 'del', id: 'nope' });
      assert.strictEqual(r.ok, false, 'del 不存在 id → ok:false');
      assert.strictEqual(r.code, 'permission_denied', 'del 不存在 id → permission_denied');
    } finally { restore(); }
  }
  // --- del 他人 _openid → permission_denied（且别人的本子不能被删）
  {
    const state = freshState();
    const { bookOps, restore } = await load(state, 'oTEST');
    try {
      const r = await bookOps.main({ op: 'del', id: 'other' });
      assert.strictEqual(r.code, 'permission_denied', 'del 他人本 → permission_denied');
      assert.ok(state.books.other, '他人本子未被删除');
    } finally { restore(); }
  }
  // --- del 本人本 → ok（happy path 没被合并改坏）
  {
    const state = freshState();
    const { bookOps, restore } = await load(state, 'oTEST');
    try {
      const r = await bookOps.main({ op: 'del', id: 'mine' });
      assert.strictEqual(r.ok, true, 'del 本人本 → ok');
      assert.ok(!state.books.mine, '本人本子已删除');
    } finally { restore(); }
  }
  // --- 错题归档失败 → 本子保留；重试后清引用并删除
  {
    const state = freshState();
    state.wrongs.w1 = { _id: 'w1', _openid: 'oTEST', bookId: 'mine' };
    state._failWrongUpdate = true;
    const { bookOps, restore } = await load(state, 'oTEST');
    try {
      const first = await bookOps.main({ op: 'del', id: 'mine' });
      assert.strictEqual(first.ok, false);
      assert.strictEqual(first.code, 'book_cleanup_failed');
      assert.ok(state.books.mine, '归档失败时本子必须保留，供重试');
      assert.strictEqual(state.wrongs.w1.bookId, 'mine');
      state._failWrongUpdate = false;
      const retry = await bookOps.main({ op: 'del', id: 'mine' });
      assert.strictEqual(retry.ok, true);
      assert.ok(!state.books.mine);
      assert.strictEqual(state.wrongs.w1.bookId, '');
    } finally { restore(); }
  }
  // --- rename 不存在 id → permission_denied
  {
    const state = freshState();
    const { bookOps, restore } = await load(state, 'oTEST');
    try {
      const r = await bookOps.main({ op: 'rename', id: 'nope', name: '新名' });
      assert.strictEqual(r.code, 'permission_denied', 'rename 不存在 id → permission_denied');
    } finally { restore(); }
  }
  // --- rename 他人 _openid → permission_denied（且别人的本子名不变）
  {
    const state = freshState();
    const { bookOps, restore } = await load(state, 'oTEST');
    try {
      const r = await bookOps.main({ op: 'rename', id: 'other', name: '被改名' });
      assert.strictEqual(r.code, 'permission_denied', 'rename 他人本 → permission_denied');
      assert.strictEqual(state.books.other.name, '别人的本', '他人本子名未被改');
    } finally { restore(); }
  }
  // --- rename 本人本 → ok
  {
    const state = freshState();
    const { bookOps, restore } = await load(state, 'oTEST');
    try {
      const r = await bookOps.main({ op: 'rename', id: 'mine', name: '改后的名' });
      assert.strictEqual(r.ok, true, 'rename 本人本 → ok');
      assert.strictEqual(state.books.mine.name, '改后的名', '本人本子名已更新');
    } finally { restore(); }
  }

  console.log('bookops-atomic-update ok');
}

run().catch(e => { console.error(e); process.exit(1); });
