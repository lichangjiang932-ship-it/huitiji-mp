// tests/deleteaccount-residual-cleanup.test.js
// P0-A: deleteAccount 必须按 _openid 清空 ai_quota / papers_quota / rate_limit /
// error_log / reports，避免注销后残留把下次重注册的用户顶到上限，或留隐私残留。
// 关键约束：任一集合不存在/为空都不能阻断注销主链。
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

function makeDb(state, opts = {}) {
  const missing = new Set(opts.missingCollections || []); // 这些集合访问时抛错
  const command = {
    inc: (n) => ({ __op: 'inc', n }),
    in: (arr) => ({ __op: 'in', arr }),
    neq: (v) => ({ __op: 'neq', v })
  };

  function matches(doc, query) {
    for (const k in query) {
      const q = query[k];
      if (q && q.__op === 'in') {
        if (!q.arr.includes(doc[k])) return false;
      } else if (q && q.__op === 'neq') {
        if (doc[k] === q.v) return false;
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
      else out[k] = v;
    }
    return out;
  }

  function guard(name) {
    if (missing.has(name)) {
      const e = new Error(`collection ${name} not exists`);
      e.errCode = -502005;
      throw e;
    }
  }

  function rows(name, query) {
    return Object.values(state[name] || {}).filter(d => matches(d, query || {}));
  }

  function chainFor(name, query) {
    const c = {
      field: () => c,
      skip: () => c,
      limit: () => c,
      get: () => { guard(name); return Promise.resolve({ data: rows(name, query) }); },
      remove: () => {
        guard(name);
        let removed = 0;
        state[name] = state[name] || {};
        Object.keys(state[name]).forEach(id => {
          if (matches(state[name][id], query || {})) { delete state[name][id]; removed++; }
        });
        return Promise.resolve({ stats: { removed } });
      },
      update: ({ data }) => {
        guard(name);
        let updated = 0;
        state[name] = state[name] || {};
        Object.keys(state[name]).forEach(id => {
          if (matches(state[name][id], query || {})) {
            state[name][id] = applyPatch(state[name][id], data); updated++;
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
            get: () => { guard(name); return Promise.resolve({ data: (state[name] || {})[id] || null }); },
            remove: () => {
              guard(name);
              state[name] = state[name] || {};
              const existed = state[name][id] !== undefined;
              delete state[name][id];
              return Promise.resolve({ stats: { removed: existed ? 1 : 0 } });
            }
          };
        },
        where(q) { return chainFor(name, q); },
        add({ data }) {
          guard(name);
          state[name] = state[name] || {};
          const id = data._id || `${name}_${Object.keys(state[name]).length + 1}`;
          state[name][id] = { _id: id, ...data };
          return Promise.resolve({ _id: id });
        }
      };
    }
  };
}

function load(db, openid, opts = {}) {
  const deletedFiles = [];
  const restore = patchRequire({
    'wx-server-sdk': {
      DYNAMIC_CURRENT_ENV: 'test',
      init() {},
      getWXContext() { return { OPENID: openid }; },
      database() { return db; },
      async deleteFile({ fileList }) {
        deletedFiles.push(...fileList);
        if (opts.deleteFile) return opts.deleteFile(fileList);
        return { fileList: fileList.map(fileID => ({ fileID, status: 0 })) };
      }
    },
    './_shared/account-guard': { guardNotDeleting: async () => null, assertNotDeleting: async () => {} },
    './_shared/rate-limit': { allow: async () => true },
    './_shared/log': { info() {}, warn() {}, error() {} }
  });
  delete require.cache[require.resolve('../cloudfunctions/deleteAccount/index.js')];
  const fn = require('../cloudfunctions/deleteAccount/index.js');
  return { fn, restore, deletedFiles };
}

async function testCleansAllResidualCollections() {
  const openid = 'oRES';
  const other = 'oOTHER';
  const state = {
    users: { u1: { _id: 'u1', _openid: openid, ageGroup: 'adult' } },
    ai_quota: {
      q1: { _id: 'q1', _openid: openid },
      q2: { _id: 'q2', _openid: other }
    },
    papers_quota: { pq1: { _id: 'pq1', _openid: openid } },
    rate_limit: { rl1: { _id: 'rl1', _openid: openid } },
    error_log: { el1: { _id: 'el1', _openid: openid } },
    reports: { rp1: { _id: 'rp1', _openid: openid } }
  };
  const { fn, restore } = load(makeDb(state), openid);
  try {
    const r = await fn.main();
    assert.strictEqual(r.ok, true);
    for (const coll of ['ai_quota', 'papers_quota', 'rate_limit', 'reports']) {
      const remaining = Object.values(state[coll]).filter(d => d._openid === openid);
      assert.strictEqual(remaining.length, 0, `${coll} residual for openid must be cleared`);
    }
    // error_log 注销过程中会写 deleteAccount_leak 之类的新行；只断言旧的 openid 残留被清，
    // 且不影响主链。这里检查原始 el1 不再存在。
    assert.strictEqual(state.error_log.el1, undefined, 'error_log residual el1 cleared');
    // 跨用户数据不能误删
    assert.ok(state.ai_quota.q2, 'other user ai_quota must not be deleted');
    // 返回值带上各集合删除计数
    assert.strictEqual(r.deleted.ai_quota, 1);
    assert.strictEqual(r.deleted.papers_quota, 1);
    assert.strictEqual(r.deleted.rate_limit, 1);
    assert.strictEqual(r.deleted.reports, 1);
  } finally { restore(); }
}

async function testSecondPassRemovesLateUsersDoc() {
  // R3 回归：syncStreak 未接 assertNotDeleting，可在注销窗口期 upsert 出一条只含
  // streak 的残留 users doc（晩于第 3 步删 users）。deleteAccount 二轮兑底必须无条件
  // 再删一次 users，否则注销不彻底。用“同 openid 两条 users doc”模拟：第3步删首条，
  // 二轮必须删掉迟到那条。没有修复时会残留 1 条。
  const openid = 'oLATE';
  const other = 'oKEEP';
  const state = {
    users: {
      u1: { _id: 'u1', _openid: openid, ageGroup: 'adult' },           // 原始 doc
      u2: { _id: 'u2', _openid: openid, vip: false, streak: { c: 9 } }, // syncStreak 迟到 upsert 残留
      uX: { _id: 'uX', _openid: other, ageGroup: 'adult' }             // 其他用户不能误删
    }
  };
  const { fn, restore } = load(makeDb(state), openid);
  try {
    const r = await fn.main();
    assert.strictEqual(r.ok, true);
    const remaining = Object.values(state.users).filter(d => d._openid === openid);
    assert.strictEqual(remaining.length, 0,
      'R3: 注销后不得残留任何本 openid 的 users doc（含 syncStreak 迟到残留）');
    assert.ok(state.users.uX, '其他用户 users doc 不能被误删');
  } finally { restore(); }
}

async function testMissingCollectionDoesNotBlock() {
  const openid = 'oRES2';
  const state = {
    users: { u1: { _id: 'u1', _openid: openid, ageGroup: 'adult' } },
    papers_quota: { pq1: { _id: 'pq1', _openid: openid } }
    // ai_quota / rate_limit / error_log / reports 集合「不存在」
  };
  // 让这些集合的访问抛错，模拟未建集合
  const db = makeDb(state, { missingCollections: ['ai_quota', 'rate_limit', 'reports'] });
  const { fn, restore } = load(db, openid);
  try {
    const r = await fn.main();
    assert.strictEqual(r.ok, true, 'missing residual collection must not block delete main chain');
    // 存在的集合仍被清
    assert.strictEqual(Object.values(state.papers_quota).length, 0, 'papers_quota still cleared');
    // 缺失集合的计数为 0（被 try 吞掉）
    assert.strictEqual(r.deleted.ai_quota, 0);
    assert.strictEqual(r.deleted.rate_limit, 0);
    assert.strictEqual(r.deleted.reports, 0);
    // users 仍被删，主链完成
    assert.strictEqual(state.users.u1, undefined, 'users doc removed despite missing collections');
  } finally { restore(); }
}

async function testStorageFailurePreservesDatabaseForRetry() {
  const openid = 'oFAIL';
  const fileID = `cloud://env/wrongs/${openid}/a.jpg`;
  const state = {
    users: { u1: { _id: 'u1', _openid: openid } },
    wrongs: { w1: { _id: 'w1', _openid: openid, imageFileID: fileID } }
  };
  const { fn, restore } = load(makeDb(state), openid, {
    deleteFile: async (fileList) => ({ fileList: fileList.map(id => ({ fileID: id, status: -1 })) })
  });
  try {
    const r = await fn.main();
    assert.strictEqual(r.ok, false);
    assert.strictEqual(r.code, 'delete_file_failed');
    assert.ok(state.wrongs.w1, 'storage failure must preserve DB reference for retry');
    assert.strictEqual(state.users.u1.deleting, false, 'failed first phase should release delete lock');
  } finally { restore(); }
}

async function testPaperAnalysisAndAllImageFieldsAreDeleted() {
  const openid = 'oFILES';
  const files = [
    `cloud://env/wrongs/${openid}/raw.jpg`,
    `cloud://env/erased/${openid}/clean.jpg`,
    `cloud://env/quark-figure/${openid}/figure.jpg`,
    `cloud://env/answer/${openid}/answer.jpg`,
    `cloud://env/paper-analysis/${openid}/page.jpg`
  ];
  const state = {
    users: { u1: { _id: 'u1', _openid: openid } },
    wrongs: { w1: {
      _id: 'w1', _openid: openid,
      imageFileID: files[0], erasedFileID: files[1], figureFileID: files[2], answerImageFileID: files[3]
    } },
    paperAnalyses: { pa1: { _id: 'pa1', _openid: openid, fileIDs: [files[4]] } }
  };
  const { fn, restore, deletedFiles } = load(makeDb(state), openid);
  try {
    const r = await fn.main();
    assert.strictEqual(r.ok, true);
    assert.strictEqual(r.deleted.paperAnalyses, 1);
    assert.deepStrictEqual(new Set(deletedFiles), new Set(files));
    assert.strictEqual(state.wrongs.w1, undefined);
    assert.strictEqual(state.paperAnalyses.pa1, undefined);
  } finally { restore(); }
}

(async () => {
  await testCleansAllResidualCollections();
  await testSecondPassRemovesLateUsersDoc();
  await testMissingCollectionDoesNotBlock();
  await testStorageFailurePreservesDatabaseForRetry();
  await testPaperAnalysisAndAllImageFieldsAreDeleted();
  console.log('deleteAccount residual cleanup ok');
})().catch(e => { console.error(e); process.exit(1); });
