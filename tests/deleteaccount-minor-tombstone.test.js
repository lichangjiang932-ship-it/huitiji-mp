// tests/deleteaccount-minor-tombstone.test.js
// P0-A: minor 是法定不可逆决策。验证完整绕过链被堵死：
//   注销 minor → deleteAccount 写 consent_tombstones 墓碑
//   → quickstart 冷启重建 users doc 时恢复 minor 锁
//   → setProfile(adult) 被拒（minor_locked）
// 反例：非 minor 用户注销不写墓碑。
// 双保险：墓碑在、doc 无 ageGroup 时，setProfile(adult) 仍被墓碑兜底拒绝。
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
  const command = {
    inc: (n) => ({ __op: 'inc', n }),
    in: (arr) => ({ __op: 'in', arr }),
    neq: (v) => ({ __op: 'neq', v }),
    gt: (v) => ({ __op: 'gt', v }),
    gte: (v) => ({ __op: 'gte', v }),
    push: (arr) => ({ __op: 'push', arr })
  };

  function matches(doc, query) {
    for (const k in query) {
      const q = query[k];
      if (q && q.__op === 'in') {
        if (!q.arr.includes(doc[k])) return false;
      } else if (q && q.__op === 'neq') {
        if (doc[k] === q.v) return false;
      } else if (q && q.__op === 'gt') {
        if (!(doc[k] > q.v)) return false;
      } else if (q && q.__op === 'gte') {
        if (!(doc[k] >= q.v)) return false;
      } else if (doc[k] !== q) {
        return false;
      }
    }
    return true;
  }

  function applyPatch(doc, data) {
    const out = { ...doc };
    for (const k in data) {
      const v = data[k];
      if (v && v.__op === 'inc') out[k] = (out[k] || 0) + v.n;
      else if (v && v.__op === 'push') out[k] = (out[k] || []).concat(v.arr);
      else out[k] = v;
    }
    return out;
  }

  function rows(name, query) {
    return Object.values(state[name] || {}).filter(d => matches(d, query || {}));
  }

  function chainFor(name, query) {
    const c = {
      field: () => c,
      skip: () => c,
      limit: () => c,
      get: () => Promise.resolve({ data: rows(name, query) }),
      count: () => Promise.resolve({ total: rows(name, query).length }),
      remove: () => {
        let removed = 0;
        state[name] = state[name] || {};
        Object.keys(state[name]).forEach(id => {
          if (matches(state[name][id], query || {})) { delete state[name][id]; removed++; }
        });
        return Promise.resolve({ stats: { removed } });
      },
      update: ({ data }) => {
        let updated = 0;
        state[name] = state[name] || {};
        Object.keys(state[name]).forEach(id => {
          if (matches(state[name][id], query || {})) {
            state[name][id] = applyPatch(state[name][id], data);
            updated++;
          }
        });
        return Promise.resolve({ stats: { updated } });
      }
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
            remove: () => {
              state[name] = state[name] || {};
              const existed = state[name][id] !== undefined;
              delete state[name][id];
              return Promise.resolve({ stats: { removed: existed ? 1 : 0 } });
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
                  state[name] = state[name] || {};
                  const cur = state[name][id];
                  if (!cur || !matches(cur, q)) return Promise.resolve({ stats: { updated: 0 } });
                  state[name][id] = applyPatch(cur, data);
                  return Promise.resolve({ stats: { updated: 1 } });
                }
              };
            }
          };
        },
        where(q) { return chainFor(name, q); },
        add({ data }) {
          state[name] = state[name] || {};
          const id = data._id || `${name}_${Object.keys(state[name]).length + 1}`;
          state[name][id] = { _id: id, ...data };
          return Promise.resolve({ _id: id });
        }
      };
    }
  };
}

function makeCloud(db, openid) {
  return {
    DYNAMIC_CURRENT_ENV: 'test',
    init() {},
    getWXContext() { return { OPENID: openid }; },
    database() { return db; },
    async deleteFile() { return { fileList: [] }; }
  };
}

function load(modPath, db, openid, extraStubs) {
  const restore = patchRequire(Object.assign({
    'wx-server-sdk': makeCloud(db, openid),
    './_shared/account-guard': { assertNotDeleting: async () => {} }
  }, extraStubs || {}));
  delete require.cache[require.resolve(modPath)];
  const fn = require(modPath);
  return { fn, restore };
}

async function testMinorBypassChainBlocked() {
  const openid = 'oMINOR';
  const state = {
    users: { u1: { _id: 'u1', _openid: openid, ageGroup: 'minor', aiConsent: false } },
    consent_tombstones: {}
  };
  const db = makeDb(state);

  // 1. 注销 minor → 应写墓碑
  {
    const { fn, restore } = load('../cloudfunctions/deleteAccount/index.js', db, openid);
    try {
      const r = await fn.main();
      assert.strictEqual(r.ok, true, 'deleteAccount should succeed');
      assert.strictEqual(state.users.u1, undefined, 'users doc removed after delete');
      const tombs = Object.values(state.consent_tombstones);
      assert.strictEqual(tombs.length, 1, 'minor delete must write exactly one tombstone');
      assert.strictEqual(tombs[0].ageGroup, 'minor', 'tombstone records minor');
      assert.strictEqual(tombs[0]._openid, openid, 'tombstone keyed by _openid');
    } finally { restore(); }
  }

  // 2. quickstart 冷启重建 users doc → 应恢复 minor
  {
    const { fn, restore } = load('../cloudfunctions/quickstart/index.js', db, openid);
    try {
      const r = await fn.main();
      assert.strictEqual(r.openid, openid);
      const rebuilt = Object.values(state.users);
      assert.strictEqual(rebuilt.length, 1, 'quickstart rebuilds exactly one users doc');
      assert.strictEqual(rebuilt[0].ageGroup, 'minor', 'quickstart must restore minor lock from tombstone');
    } finally { restore(); }
  }

  // 3. setProfile(adult) → 被拒
  {
    const { fn, restore } = load('../cloudfunctions/setProfile/index.js', db, openid);
    try {
      const r = await fn.main({ ageGroup: 'adult' });
      assert.strictEqual(r.ok, false, 'setProfile(adult) must be rejected');
      assert.strictEqual(r.code, 'minor_locked', 'rejection code is minor_locked');
      const doc = Object.values(state.users)[0];
      assert.strictEqual(doc.ageGroup, 'minor', 'ageGroup stays minor after rejected adult switch');
    } finally { restore(); }
  }
}

async function testNonMinorDeleteWritesNoTombstone() {
  const openid = 'oADULT';
  const state = {
    users: { u1: { _id: 'u1', _openid: openid, ageGroup: 'adult', aiConsent: true } },
    consent_tombstones: {}
  };
  const db = makeDb(state);
  const { fn, restore } = load('../cloudfunctions/deleteAccount/index.js', db, openid);
  try {
    const r = await fn.main();
    assert.strictEqual(r.ok, true);
    assert.strictEqual(Object.keys(state.consent_tombstones).length, 0,
      'non-minor delete must NOT write a tombstone');
  } finally { restore(); }
}

async function testSetProfileTombstoneFallback() {
  // 双保险：users doc 无 ageGroup（例如手工重建漏恢复），但墓碑仍在 → setProfile(adult) 仍被拒。
  const openid = 'oFALLBACK';
  const state = {
    users: { u1: { _id: 'u1', _openid: openid } },
    consent_tombstones: { t1: { _id: 't1', _openid: openid, ageGroup: 'minor' } }
  };
  const db = makeDb(state);
  const { fn, restore } = load('../cloudfunctions/setProfile/index.js', db, openid);
  try {
    const r = await fn.main({ ageGroup: 'adult' });
    assert.strictEqual(r.ok, false, 'tombstone fallback must reject adult even when doc has no ageGroup');
    assert.strictEqual(r.code, 'minor_locked');
  } finally { restore(); }
}

(async () => {
  await testMinorBypassChainBlocked();
  await testNonMinorDeleteWritesNoTombstone();
  await testSetProfileTombstoneFallback();
  console.log('deleteAccount minor tombstone ok');
})().catch(e => { console.error(e); process.exit(1); });
