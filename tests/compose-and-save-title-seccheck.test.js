// tests/compose-and-save-title-seccheck.test.js
// P0: 组卷标题（用户可控文本，落库 + 嵌入 PDF）必须过 msgSecCheck。
// 断言：风险标题被拒（content_blocked），且不扣任何配额、不写 papers；
//       平台 SDK 抖动时 fail-open 放行（与 addWrong 同口径）。
const assert = require('assert');
const Module = require('module');

// 全局成本熔断会向 ai_quota 写 __global___cost_<date> 计数文档，污染
// 「secCheck 拒绝时 ai_quota 必须为 0」断言 —— 本文件只测 secCheck 语义，关闭熔断。
process.env.AI_GLOBAL_DAILY_CAP = '0';

function patchRequire(stubMap) {
  const original = Module.prototype.require;
  Module.prototype.require = function (id) {
    if (Object.prototype.hasOwnProperty.call(stubMap, id)) return stubMap[id];
    return original.apply(this, arguments);
  };
  return () => { Module.prototype.require = original; };
}

function makeDb(state) {
  const _cmd = {
    inc: (n) => ({ __op: 'inc', n }),
    in: (arr) => ({ __op: 'in', arr }),
    lt: (v) => ({ __op: 'lt', v }),
    gt: (v) => ({ __op: 'gt', v }),
    gte: (v) => ({ __op: 'gte', v }),
    lte: (v) => ({ __op: 'lte', v }),
  };
  function chainFor(name, query) {
    const all = () => Object.values(state[name] || {});
    const filt = () => all().filter(it => {
      for (const k in query) {
        const q = query[k];
        if (q && q.__op === 'in') { if (!q.arr.includes(it[k])) return false; }
        else if (q && typeof q === 'object') { /* ignore complex */ }
        else if (it[k] !== q) return false;
      }
      return true;
    });
    const c = {
      field: () => c,
      limit: () => ({ get: () => Promise.resolve({ data: filt() }) }),
      get: () => Promise.resolve({ data: filt() }),
      count: () => Promise.resolve({ total: filt().length }),
      update: ({ data }) => { filt().forEach(it => Object.assign(it, data)); return Promise.resolve({ stats: { updated: filt().length } }); },
    };
    return c;
  }
  const applyInc = (cur, data) => {
    const out = { ...cur };
    for (const k in data) {
      const v = data[k];
      if (v && v.__op === 'inc') out[k] = (out[k] || 0) + v.n;
      else out[k] = v;
    }
    return out;
  };
  const condMatches = (cur, cond) => {
    if (!cur) return false;
    for (const k in cond) {
      const c = cond[k];
      if (c && c.__op === 'lt') { if (!(cur[k] < c.v)) return false; }
      else if (c && c.__op === 'gt') { if (!(cur[k] > c.v)) return false; }
      else if (c && c.__op === 'gte') { if (!(cur[k] >= c.v)) return false; }
      else if (c && typeof c === 'object') { /* skip */ }
      else if (cur[k] !== c) return false;
    }
    return true;
  };
  return {
    command: _cmd,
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
              state[name][id] = applyInc(cur, data);
              return Promise.resolve({ stats: { updated: 1 } });
            },
            set: ({ data }) => { state[name] = state[name] || {}; state[name][id] = Object.assign({ _id: id }, data); return Promise.resolve({}); },
            where(cond) {
              return {
                update: ({ data }) => {
                  const cur = (state[name] || {})[id];
                  if (!condMatches(cur, cond)) return Promise.resolve({ stats: { updated: 0 } });
                  state[name][id] = applyInc(cur, data);
                  return Promise.resolve({ stats: { updated: 1 } });
                }
              };
            }
          };
        },
        where(q) { return chainFor(name, q); },
        add: ({ data }) => {
          const id = data._id || ('id_' + Object.keys(state[name] || {}).length);
          state[name] = state[name] || {};
          state[name][id] = Object.assign({ _id: id }, data);
          return Promise.resolve({ _id: id });
        },
      };
    },
  };
}

function loadComposeAndSave(state, msgSecCheck) {
  const cloudStub = {
    DYNAMIC_CURRENT_ENV: 'test',
    init() {},
    getWXContext() { return { OPENID: 'oTEST1' }; },
    database() { return makeDb(state); },
    openapi: { security: { msgSecCheck } },
  };
  const restore = patchRequire({
    'wx-server-sdk': cloudStub,
    './_shared/account-guard': { guardNotDeleting: async () => null, assertNotDeleting: async () => {} },
  });
  delete require.cache[require.resolve('../cloudfunctions/composeAndSave/index.js')];
  const cs = require('../cloudfunctions/composeAndSave/index.js');
  return { cs, restore };
}

function freshState() {
  return {
    wrongs: {
      w1: { _id: 'w1', _openid: 'oTEST1', subject: '语文', grade: '七年级上' },
      w2: { _id: 'w2', _openid: 'oTEST1', subject: '语文', grade: '七年级上' },
    },
    papers: {},
    papers_quota: {},
    ai_quota: {},
    rate_limit: {},
  };
}

async function testRiskyTitleRejectedNoQuota() {
  const state = freshState();
  // msgSecCheck 命中风险词 → 抛 87014
  const { cs, restore } = loadComposeAndSave(state, async () => { throw { errCode: 87014, errMsg: 'risky' }; });
  try {
    const r = await cs.main({ wrongIds: ['w1', 'w2'], title: '违禁标题' });
    assert.strictEqual(r.ok, false, 'risky title must be rejected');
    assert.strictEqual(r.code, 'content_blocked', 'must carry content_blocked code');
    // 关键：secCheck 在扣配额之前，被拒不应占用任何名额，也不写 papers
    assert.strictEqual(Object.keys(state.papers).length, 0, 'no paper written on block');
    assert.strictEqual(Object.keys(state.papers_quota).length, 0, 'papers_quota untouched');
    assert.strictEqual(Object.keys(state.ai_quota).length, 0, 'daily quota untouched');
  } finally { restore(); }
}

async function testSdkErrorFailClosed() {
  const state = freshState();
  // 2026-07 决策：写入路径（addWrong/updateWrong/composeAndSave）改为 fail-closed。
  // 平台抖动（网络错，非 87014/risky/content）时宁可拒这次组卷，也不放未审文本落库。
  const { cs, restore } = loadComposeAndSave(state, async () => { throw { errCode: -1, errMsg: 'ESOCKETTIMEDOUT' }; });
  try {
    const r = await cs.main({ wrongIds: ['w1', 'w2'], title: '正常标题' });
    assert.strictEqual(r.ok, false, 'sdk jitter should fail-closed on write path');
    assert.strictEqual(r.code, 'content_blocked', 'blocked writes use the content_blocked code');
    assert.strictEqual(Object.keys(state.papers).length, 0, 'no paper written when moderation is unavailable');
    assert.strictEqual(Object.keys(state.ai_quota).length, 0, 'daily quota untouched on fail-closed');
  } finally { restore(); }
}

async function testCleanTitlePasses() {
  const state = freshState();
  let checked = '';
  const { cs, restore } = loadComposeAndSave(state, async ({ content }) => { checked = content; return {}; });
  try {
    const r = await cs.main({ wrongIds: ['w1', 'w2'], title: '期中复习卷' });
    assert.strictEqual(r.ok, true, 'clean title passes');
    assert.strictEqual(checked, '期中复习卷', 'title must actually be sent to msgSecCheck');
  } finally { restore(); }
}

(async () => {
  await testRiskyTitleRejectedNoQuota();
  await testSdkErrorFailClosed();
  await testCleanTitlePasses();
  console.log('compose-and-save-title-seccheck ok');
})().catch(e => { console.error(e); process.exit(1); });
