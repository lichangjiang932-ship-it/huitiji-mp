// tests/compose-quota-refund.test.js
// Failed compose attempts must not consume paper or daily quotas.
// 本测试聚焦其他行为，关掉全功能 VIP 门禁（vip-gate 急停开关），fake db 无 users 档案
process.env.VIP_GATE_DISABLED = '1';
const assert = require('assert');
const Module = require('module');
// compose 每日桶的 key 用北京时间业务日（cnDayKey）：UTC 日期拼期望会在北京 0-8 点窗口必挂
const { cnDayKey } = require('../cloudfunctions/common/lib/day-key');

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
    lt: (v) => ({ __op: 'lt', v }),
    gt: (v) => ({ __op: 'gt', v })
  };

  function applyPatch(cur, data) {
    const patched = { ...cur };
    for (const k in data) {
      const v = data[k];
      if (v && v.__op === 'inc') patched[k] = (patched[k] || 0) + v.n;
      else patched[k] = v;
    }
    return patched;
  }

  function matches(doc, query) {
    for (const k in query) {
      const q = query[k];
      if (q && q.__op === 'in') {
        if (!q.arr.includes(doc[k])) return false;
      } else if (q && q.__op === 'lt') {
        if (!(doc[k] < q.v)) return false;
      } else if (q && q.__op === 'gt') {
        if (!(doc[k] > q.v)) return false;
      } else if (doc[k] !== q) {
        return false;
      }
    }
    return true;
  }

  function chainFor(name, query) {
    const all = Object.values(state[name] || {});
    const filtered = query ? all.filter(it => matches(it, query)) : all;
    const c = {
      field: () => c,
      get: () => Promise.resolve({ data: filtered }),
      count: () => Promise.resolve({ total: filtered.length }),
      // 2026-09：实现已把「条件原子更新」从 `.doc(id).where(cond)`（真实 SDK 上不存在）
      // 统一改为 `collection.where({ _id, ...cond })`，而本 mock 的 chain 原先只有
      // field/get/count —— 条件更新一调就抛错，把 chargeDailyQuota 打成 quota_busy，
      // 上层 assertGlobalAICap 于是误报 ai_capacity。这里补齐同样语义的 update。
      update: ({ data }) => {
        const hits = (Object.values(state[name] || {})).filter(it => matches(it, query || {}));
        hits.forEach((it) => {
          state[name][it._id] = applyPatch(it, data);
        });
        return Promise.resolve({ stats: { updated: hits.length } });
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
            },
            get: () => Promise.resolve({ data: (state[name] || {})[id] || null }),
            update: ({ data }) => {
              state[name] = state[name] || {};
              const cur = state[name][id];
              if (!cur) return Promise.resolve({ stats: { updated: 0 } });
              state[name][id] = applyPatch(cur, data);
              return Promise.resolve({ stats: { updated: 1 } });
            },
            set: ({ data }) => {
              state[name] = state[name] || {};
              state[name][id] = { _id: id, ...data };
              return Promise.resolve({});
            }
          };
        },
        where(q) { return chainFor(name, q); },
        add: ({ data }) => {
          const id = data._id || 'paper_1';
          state[name] = state[name] || {};
          state[name][id] = { _id: id, ...data };
          return Promise.resolve({ _id: id });
        }
      };
    }
  };
}

const state = {
  wrongs: {
    w1: { _id: 'w1', _openid: 'oTEST1', title: '错题1' }
  },
  papers_quota: {
    'papers:oTEST1': { _id: 'papers:oTEST1', _openid: 'oTEST1', total: 0 }
  },
  ai_quota: {}
};

const db = makeDb(state);
const cloudStub = {
  DYNAMIC_CURRENT_ENV: 'test',
  init() {},
  getWXContext() { return { OPENID: 'oTEST1' }; },
  database() { return db; },
  // 2026-07: composeAndSave 的标题内容安全改为 fail-closed，缺 SDK 即拒。
  // 本用例测的是配额退款，不是内容安全，所以给一个恒放行的 msgSecCheck 桩。
  openapi: { security: { msgSecCheck: async () => ({ errCode: 0 }) } }
};

const restore = patchRequire({
  'wx-server-sdk': cloudStub,
  './_shared/account-guard': { guardNotDeleting: async () => null, assertNotDeleting: async () => {} },
  './_shared/rate-limit': { allow: async () => true }
});

delete require.cache[require.resolve('../cloudfunctions/composeAndSave/index.js')];
const cs = require('../cloudfunctions/composeAndSave/index.js');

(async () => {
  try {
    const r = await cs.main({ wrongIds: ['w1', 'missing'], title: 'bad paper' });
    assert.strictEqual(r.ok, false);
    assert.strictEqual(r.code, 'permission_denied');
    assert.strictEqual(state.papers_quota['papers:oTEST1'].total, 0, 'paper quota should be refunded');
    const dailyKey = Object.keys(state.ai_quota).find(k => k.startsWith('compose:oTEST1:'));
    assert.ok(!dailyKey || state.ai_quota[dailyKey].count === 0, 'daily quota should be refunded');
    assert.strictEqual(Object.keys(state.papers || {}).length, 0, 'failed compose must not create a paper');

    const today = cnDayKey();
    const fullDailyKey = `compose:oTEST1:${today}`;
    state.ai_quota[fullDailyKey] = {
      _id: fullDailyKey,
      _openid: 'oTEST1',
      date: today,
      kind: 'compose',
      count: 50
    };

    const over = await cs.main({ wrongIds: ['w1'], title: 'over daily limit' });
    assert.strictEqual(over.ok, false);
    assert.strictEqual(over.msg, 'compose_over_limit');
    assert.strictEqual(state.ai_quota[fullDailyKey].count, 50, 'daily quota over-limit path must not reset count');
    assert.strictEqual(state.papers_quota['papers:oTEST1'].total, 0, 'paper quota should be refunded when daily quota is full');
    assert.strictEqual(Object.keys(state.papers || {}).length, 0, 'daily over-limit must not create a paper');

    console.log('compose quota refund ok');
    restore();
  } catch (e) {
    restore();
    throw e;
  }
})().catch(e => { console.error(e); process.exit(1); });
