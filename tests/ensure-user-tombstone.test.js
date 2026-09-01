// tests/ensure-user-tombstone.test.js · P1-A 试用墓碑旁路收敛
//
// 契约：所有建 users doc 的云函数（setProfile/syncStreak/quickstart/vipOrder）都走
// _shared/ensure-user.ensureUser，建档前先查 consent_tombstones：
//   (a) 墓碑存在 → 恢复墓碑 trialEndAt（不发新一轮 3 天试用）；
//   (b) 墓碑不存在 → 发首次 3 天试用（createdAt + TRIAL_MS）；
//   (c) doc 已存在 → 只 update patch，不重置 trialEndAt/createdAt。
// 防「注销→重建账号/抢先建档→刷新试用」白嫖（openid 对同一用户恒定）。
const assert = require('assert');
const Module = require('module');

const DAY = 24 * 60 * 60 * 1000;
const TRIAL_MS = 3 * DAY;

// —— 有状态 fake db（覆盖 where/limit/get、doc().update、add）——
function makeDb(state) {
  function rows(name, query) {
    return Object.values(state[name] || {}).filter(d => {
      for (const k in (query || {})) if (d[k] !== query[k]) return false;
      return true;
    });
  }
  function chain(name, query) {
    const c = {
      field: () => c,
      limit: () => c,
      skip: () => c,
      get: () => Promise.resolve({ data: rows(name, query) }),
    };
    return c;
  }
  return {
    command: { push: (arr) => ({ __op: 'push', arr }) },
    serverDate() { return new Date('2026-06-13T00:00:00Z'); },
    collection(name) {
      return {
        where(q) { return chain(name, q); },
        doc(id) {
          return {
            update: ({ data }) => {
              state[name] = state[name] || {};
              const cur = state[name][id];
              if (!cur) return Promise.resolve({ stats: { updated: 0 } });
              const out = { ...cur };
              for (const k in data) {
                const v = data[k];
                if (v && v.__op === 'push') out[k] = (out[k] || []).concat(v.arr);
                else out[k] = v;
              }
              state[name][id] = out;
              return Promise.resolve({ stats: { updated: 1 } });
            },
          };
        },
        add: ({ data }) => {
          state[name] = state[name] || {};
          const id = data._id || (name + '_' + (Object.keys(state[name]).length + 1));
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
    async deleteFile() { return { fileList: [] }; },
  };
}

// Module._load 拦截：桩 wx-server-sdk + account-guard/rate-limit，
// 但 _shared/ensure-user 与 _shared/vip-gate 用真实实现（验证集成而非桩）。
function load(modPath, state, openid) {
  const origLoad = Module._load;
  Module._load = function (request, parent, ...rest) {
    if (request === 'wx-server-sdk') return makeCloud(state, openid);
    if (/_shared\/account-guard$/.test(request)) return { guardNotDeleting: async () => null, assertNotDeleting: async () => {} };
    if (/_shared\/rate-limit$/.test(request)) return { allow: async () => true };
    return origLoad.call(this, request, parent, ...rest);
  };
  delete require.cache[require.resolve(modPath)];
  const fn = require(modPath);
  return { fn, restore: () => { Module._load = origLoad; } };
}

function onlyUser(state) {
  const users = Object.values(state.users || {});
  assert.strictEqual(users.length, 1, '应恰好 1 个 users doc，实际 ' + users.length);
  return users[0];
}

// ===== 直接单测 ensure-user 模块 =====
async function testModuleDirect() {
  const eu = require('../cloudfunctions/common/lib/ensure-user.js');

  // (a) 墓碑存在 → 恢复墓碑 trialEndAt，不发新试用
  {
    const tombEnd = new Date(Date.now() - 5 * DAY); // 早已过期的墓碑试用
    const state = {
      users: {},
      consent_tombstones: { t1: { _id: 't1', _openid: 'oA', trialEndAt: tombEnd, ageGroup: 'minor' } },
    };
    const db = makeDb(state);
    const r = await eu.ensureUser(db, 'oA', {});
    assert.strictEqual(r.created, true, '应建档');
    const u = onlyUser(state);
    assert.strictEqual(new Date(u.trialEndAt).getTime(), tombEnd.getTime(),
      '墓碑命中：trialEndAt 必须等于墓碑值（不发新试用）');
    assert.ok(new Date(u.trialEndAt).getTime() < Date.now(),
      '恢复的试用应仍是过期态（防注销重置白嫖）');
    assert.strictEqual(u.ageGroup, 'minor', '墓碑 minor 锁应恢复');
  }

  // (b) 墓碑不存在 → 发首次 3 天试用
  {
    const state = { users: {}, consent_tombstones: {} };
    const db = makeDb(state);
    const before = Date.now();
    const r = await eu.ensureUser(db, 'oB', {});
    assert.strictEqual(r.created, true);
    const u = onlyUser(state);
    const end = new Date(u.trialEndAt).getTime();
    assert.ok(end >= before + TRIAL_MS - 5000 && end <= Date.now() + TRIAL_MS + 5000,
      '无墓碑：trialEndAt 应为 now + 3 天，实际差 ' + (end - before));
  }

  // (c) doc 已存在 → 只 update patch，不重置 trialEndAt/createdAt
  {
    const existEnd = new Date(Date.now() + 1 * DAY);
    const created = new Date(Date.now() - 2 * DAY);
    const state = {
      users: { u1: { _id: 'u1', _openid: 'oC', vip: false, trialEndAt: existEnd, createdAt: created } },
      consent_tombstones: {},
    };
    const db = makeDb(state);
    const r = await eu.ensureUser(db, 'oC', { nickname: '小明' });
    assert.strictEqual(r.created, false, 'doc 已存在不应重新建档');
    const u = onlyUser(state);
    assert.strictEqual(new Date(u.trialEndAt).getTime(), existEnd.getTime(),
      '已存在 doc 的 trialEndAt 不可被重置');
    assert.strictEqual(new Date(u.createdAt).getTime(), created.getTime(),
      'createdAt 不可被重置');
    assert.strictEqual(u.nickname, '小明', 'patch 应写入');
  }
}

// ===== setProfile 经 ensure-user 建档 =====
async function testSetProfile() {
  // (a) 墓碑存在 → setProfile 首次建档恢复墓碑 trialEndAt，不发新试用
  {
    const tombEnd = new Date(Date.now() - 5 * DAY);
    const state = {
      users: {},
      consent_tombstones: { t1: { _id: 't1', _openid: 'oSP', trialEndAt: tombEnd } },
    };
    const { fn, restore } = load('../cloudfunctions/setProfile/index.js', state, 'oSP');
    try {
      const r = await fn.main({ nickname: 'Tom' });
      assert.strictEqual(r.ok, true, 'setProfile 应成功');
      const u = onlyUser(state);
      assert.strictEqual(new Date(u.trialEndAt).getTime(), tombEnd.getTime(),
        'setProfile 抢先建档必须恢复墓碑 trialEndAt（堵旁路）');
      assert.strictEqual(u.nickname, 'Tom', '资料字段应写入');
    } finally { restore(); }
  }

  // (b) 墓碑不存在 → setProfile 建档发首次 3 天试用
  {
    const state = { users: {}, consent_tombstones: {} };
    const { fn, restore } = load('../cloudfunctions/setProfile/index.js', state, 'oSP2');
    try {
      const before = Date.now();
      await fn.main({ nickname: 'Jane' });
      const u = onlyUser(state);
      const end = new Date(u.trialEndAt).getTime();
      assert.ok(end >= before + TRIAL_MS - 5000, 'setProfile 无墓碑应发 3 天试用');
    } finally { restore(); }
  }

  // (c) doc 已存在 → setProfile 只 update，不重置 trialEndAt
  {
    const existEnd = new Date(Date.now() + 1 * DAY);
    const state = {
      users: { u1: { _id: 'u1', _openid: 'oSP3', vip: false, trialEndAt: existEnd } },
      consent_tombstones: {},
    };
    const { fn, restore } = load('../cloudfunctions/setProfile/index.js', state, 'oSP3');
    try {
      await fn.main({ nickname: 'Bob' });
      const u = onlyUser(state);
      assert.strictEqual(new Date(u.trialEndAt).getTime(), existEnd.getTime(),
        'setProfile 更新既有 doc 不可重置 trialEndAt');
      assert.strictEqual(u.nickname, 'Bob');
    } finally { restore(); }
  }
}

// ===== syncStreak 经 ensure-user 建档 =====
async function testSyncStreak() {
  // 墓碑存在 → syncStreak 抢先建档恢复墓碑 trialEndAt，不发新试用
  const tombEnd = new Date(Date.now() - 5 * DAY);
  const state = {
    users: {},
    consent_tombstones: { t1: { _id: 't1', _openid: 'oSS', trialEndAt: tombEnd } },
    rate_limit: {},
  };
  const { fn, restore } = load('../cloudfunctions/syncStreak/index.js', state, 'oSS');
  try {
    const r = await fn.main({ patch: { currentStreak: 1, lastActiveDate: '2026-06-13' } });
    assert.strictEqual(r.ok, true, 'syncStreak 应成功');
    const u = onlyUser(state);
    assert.strictEqual(new Date(u.trialEndAt).getTime(), tombEnd.getTime(),
      'syncStreak 抢先建档必须恢复墓碑 trialEndAt（堵旁路）');
    assert.ok(u.streak && u.streak.currentStreak === 1, 'streak 应写入');
  } finally { restore(); }
}

(async () => {
  await testModuleDirect();
  await testSetProfile();
  await testSyncStreak();
  console.log('ensure-user tombstone ok');
})().catch(e => { console.error(e); process.exit(1); });
