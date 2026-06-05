// tests/quickstart-deleting-guard.test.js
// M10: quickstart 补 assertNotDeleting——注销进行中（users.deleting=true 未过 TTL）禁止重建 users doc，
// 避免「注销 → 冷启 quickstart → 重建空 doc」复活刚注销账号。
// 用真实 _shared/account-guard（读 users.deleting 标志）验证集成而非桩。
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

function makeDb(state) {
  function chain(name, query) {
    const sel = () => Object.values(state[name] || {}).filter(d => {
      for (const k in (query || {})) if (d[k] !== query[k]) return false;
      return true;
    });
    const c = {
      field: () => c,
      limit: () => c,
      get: () => Promise.resolve({ data: sel() }),
    };
    return c;
  }
  return {
    serverDate() { return new Date(); },
    collection(name) {
      return {
        where(q) { return chain(name, q); },
        doc(id) {
          return {
            update: ({ data }) => { state[name][id] = { ...state[name][id], ...data }; return Promise.resolve({ stats: { updated: 1 } }); },
          };
        },
        add: ({ data }) => {
          state[name] = state[name] || {};
          const id = 'u_' + (Object.keys(state[name]).length + 1);
          state[name][id] = { _id: id, ...data };
          return Promise.resolve({ _id: id });
        },
      };
    },
  };
}

function makeCloud(state, openid) {
  return {
    DYNAMIC_CURRENT_ENV: 'test',
    init() {},
    getWXContext() { return { OPENID: openid, APPID: 'app', UNIONID: '' }; },
    database() { return makeDb(state); },
  };
}

async function load(state, openid) {
  // 只桩 wx-server-sdk；account-guard 用真实 _shared 实现
  const restore = patchRequire({ 'wx-server-sdk': makeCloud(state, openid) });
  delete require.cache[require.resolve('../cloudfunctions/quickstart/index.js')];
  const quickstart = require('../cloudfunctions/quickstart/index.js');
  return { quickstart, restore };
}

async function run() {
  // --- 注销进行中（deleting=true，未过 TTL）→ 不重建、返回 deleting:true
  {
    const state = { users: { u1: { _id: 'u1', _openid: 'oTEST', deleting: true, deletingAt: Date.now() } } };
    const before = Object.keys(state.users).length;
    const { quickstart, restore } = await load(state, 'oTEST');
    try {
      const r = await quickstart.main();
      assert.strictEqual(r.deleting, true, '注销中 → 返回 deleting:true');
      assert.strictEqual(r.streak, null, '注销中 → 不下发 streak');
      assert.strictEqual(Object.keys(state.users).length, before, '注销中 → 未新增 users doc');
    } finally { restore(); }
  }

  // --- 正常新用户（users 为空、无注销标志）→ 重建 users doc
  {
    const state = { users: {} };
    const { quickstart, restore } = await load(state, 'oNEW');
    try {
      const r = await quickstart.main();
      assert.ok(!r.deleting, '新用户 → 无 deleting 标志');
      assert.strictEqual(Object.keys(state.users).length, 1, '新用户 → 重建 1 个 users doc');
    } finally { restore(); }
  }

  // --- 注销已超 TTL（deletingAt 远在 30min 前）→ 放行，按已存 doc 正常返回
  {
    const old = Date.now() - 40 * 60 * 1000;
    const state = { users: { u1: { _id: 'u1', _openid: 'oTEST', deleting: true, deletingAt: old, streak: { currentStreak: 3 } } } };
    const { quickstart, restore } = await load(state, 'oTEST');
    try {
      const r = await quickstart.main();
      assert.ok(!r.deleting, 'TTL 过期 → 不再视为注销中');
      assert.ok(r.streak && r.streak.currentStreak === 3, 'TTL 过期 → 正常下发 streak');
    } finally { restore(); }
  }

  console.log('quickstart-deleting-guard ok');
}

run().catch(e => { console.error(e); process.exit(1); });
