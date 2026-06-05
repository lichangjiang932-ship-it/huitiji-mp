// tests/syncstreak-sanity.test.js
// M9: 服务端校验 currentStreak 合理性，拒绝超过「上线日(2024-01-01) → lastActiveDate」间距的数值，
// 防客户端把 currentStreak 直接刷到 clampInt 上限(1e6)。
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
  return {
    serverDate() { return new Date(); },
    collection(name) {
      return {
        where() {
          return {
            limit() {
              return { get: () => Promise.resolve({ data: Object.values(state[name] || {}) }) };
            },
          };
        },
        doc(id) {
          return {
            update: ({ data }) => {
              state[name][id] = { ...state[name][id], ...data };
              return Promise.resolve({ stats: { updated: 1 } });
            },
          };
        },
        add: ({ data }) => {
          const id = 'u_' + (Object.keys(state[name] || {}).length + 1);
          state[name] = state[name] || {};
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
  };
}

async function load(state) {
  const restore = patchRequire({ 'wx-server-sdk': makeCloud(state) });
  delete require.cache[require.resolve('../cloudfunctions/syncStreak/index.js')];
  const syncStreak = require('../cloudfunctions/syncStreak/index.js');
  return { syncStreak, restore };
}

async function run() {
  // --- 超界：1e6 currentStreak + 近期 lastActiveDate → 被拒
  {
    const state = { users: { u1: { _id: 'u1', _openid: 'oTEST', streak: {} } } };
    const { syncStreak, restore } = await load(state);
    try {
      const r = await syncStreak.main({ patch: { currentStreak: 1e6, lastActiveDate: '2025-06-01' } });
      assert.strictEqual(r.ok, false, '1e6 streak → ok:false');
      assert.strictEqual(r.code, 'invalid_streak', '1e6 streak → invalid_streak');
      // 脏数据不得落库
      assert.deepStrictEqual(state.users.u1.streak, {}, 'streak 未被脏写');
    } finally { restore(); }
  }

  // --- 合理值：5 天 + 近期日期 → 接受并入库
  {
    const state = { users: { u1: { _id: 'u1', _openid: 'oTEST', streak: {} } } };
    const { syncStreak, restore } = await load(state);
    try {
      const r = await syncStreak.main({ patch: { currentStreak: 5, lastActiveDate: '2025-06-01' } });
      assert.strictEqual(r.ok, true, '合理 streak → ok');
      assert.strictEqual(r.streak.currentStreak, 5, 'currentStreak=5 入库');
      assert.strictEqual(state.users.u1.streak.currentStreak, 5, 'doc 已更新');
    } finally { restore(); }
  }

  // --- 边界：恰好等于「上线日 → lastActiveDate」间距 → 接受
  {
    const state = { users: { u1: { _id: 'u1', _openid: 'oTEST', streak: {} } } };
    const { syncStreak, restore } = await load(state);
    try {
      // 2024-01-01 → 2024-01-11 间距 10 天 + 1 = 11，传 11 应通过
      const r = await syncStreak.main({ patch: { currentStreak: 11, lastActiveDate: '2024-01-11' } });
      assert.strictEqual(r.ok, true, '边界值 = 上界 → ok');
    } finally { restore(); }
  }

  // --- 超界 1 天：12 > 上界 11 → 被拒
  {
    const state = { users: { u1: { _id: 'u1', _openid: 'oTEST', streak: {} } } };
    const { syncStreak, restore } = await load(state);
    try {
      const r = await syncStreak.main({ patch: { currentStreak: 12, lastActiveDate: '2024-01-11' } });
      assert.strictEqual(r.code, 'invalid_streak', '12 > 上界 11 → invalid_streak');
    } finally { restore(); }
  }

  console.log('syncstreak-sanity ok');
}

run().catch(e => { console.error(e); process.exit(1); });
