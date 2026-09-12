// tests/del-paper.test.js
// delPaper must release the same quota document charged by composeAndSave,
// and must not lose exportFileID tracking when cloud file deletion fails.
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
    gt: (v) => ({ __op: 'gt', v }),
    // 生产代码 P0-A 已从 _.gt(0) 改为 _.gte(removed)：余额必须 >= 实际删除数才扣，
    // 防「越扣越下溢」。mock 同步补 gte，语义 doc[k] >= v。
    gte: (v) => ({ __op: 'gte', v })
  };

  function matches(doc, query) {
    for (const k in query) {
      const q = query[k];
      if (q && q.__op === 'in') {
        if (!q.arr.includes(doc[k])) return false;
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
      else out[k] = v;
    }
    return out;
  }

  function chainFor(name, query) {
    const c = {
      field: () => c,
      get: () => Promise.resolve({ data: Object.values(state[name] || {}).filter(d => matches(d, query || {})) }),
      // 2026-09：实现已把「条件原子更新」从 `.doc(id).where(cond)`（真实 SDK 上不存在）
      // 统一改为 `collection.where({ _id, ...cond })`。delPaper 释放 papers_quota 槽位
      // 走的就是这条路径，本 mock 原先缺 update → 抛错被 catch 吞掉 → freed 恒为 0。
      update: ({ data }) => {
        state[name] = state[name] || {};
        const hits = Object.keys(state[name]).filter(id => matches(state[name][id], query || {}));
        hits.forEach((id) => { state[name][id] = applyPatch(state[name][id], data); });
        return Promise.resolve({ stats: { updated: hits.length } });
      },
      remove: () => {
        let removed = 0;
        state[name] = state[name] || {};
        Object.keys(state[name]).forEach(id => {
          if (matches(state[name][id], query || {})) {
            delete state[name][id];
            removed++;
          }
        });
        return Promise.resolve({ stats: { removed } });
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

async function loadDelPaper(state, deleteFile) {
  const db = makeDb(state);
  const cloudStub = {
    DYNAMIC_CURRENT_ENV: 'test',
    init() {},
    getWXContext() { return { OPENID: 'oTEST' }; },
    database() { return db; },
    deleteFile
  };
  const restore = patchRequire({
    'wx-server-sdk': cloudStub,
    './_shared/account-guard': { guardNotDeleting: async () => null, assertNotDeleting: async () => {} }
  });
  delete require.cache[require.resolve('../cloudfunctions/delPaper/index.js')];
  const fn = require('../cloudfunctions/delPaper/index.js');
  return { fn, restore };
}

async function testDeletesPaperAndRefundsTotal() {
  const state = {
    papers: {
      // 路径形态必须是真实导出路径（papers/<openid>/...），isOwnedPathStrict 才放行
      p1: { _id: 'p1', _openid: 'oTEST', exportFileID: 'cloud://env-x/papers/oTEST/p1.pdf' }
    },
    papers_quota: {
      'papers:oTEST': { _id: 'papers:oTEST', _openid: 'oTEST', total: 1 }
    }
  };
  const deleted = [];
  const { fn, restore } = await loadDelPaper(state, async ({ fileList }) => {
    deleted.push(...fileList);
    return { fileList: fileList.map(fileID => ({ fileID, status: 0 })) };
  });
  try {
    const r = await fn.main({ id: 'p1' });
    assert.strictEqual(r.ok, true);
    assert.strictEqual(r.removed, 1);
    assert.strictEqual(r.freed, 1);
    assert.deepStrictEqual(deleted, ['cloud://env-x/papers/oTEST/p1.pdf']);
    assert.strictEqual(state.papers.p1, undefined, 'paper document should be removed');
    assert.strictEqual(state.papers_quota['papers:oTEST'].total, 0, 'papers quota total should be decremented');
  } finally {
    restore();
  }
}

async function testForeignFileIdIsSkippedNotDeleted() {
  // papers 客户端可直写 exportFileID：指向他人文件的伪造 fileID 必须跳过删除，
  // 但 paper 文档本身（用户自己的数据）仍正常删除并释放配额。
  const state = {
    papers: {
      p3: { _id: 'p3', _openid: 'oTEST', exportFileID: 'cloud://env-x/wrongs/oVICTIM/secret.jpg' }
    },
    papers_quota: {
      'papers:oTEST': { _id: 'papers:oTEST', _openid: 'oTEST', total: 1 }
    },
    error_log: {}
  };
  const deleted = [];
  const { fn, restore } = await loadDelPaper(state, async ({ fileList }) => {
    deleted.push(...fileList);
    return { fileList: fileList.map(fileID => ({ fileID, status: 0 })) };
  });
  try {
    const r = await fn.main({ id: 'p3' });
    assert.strictEqual(r.ok, true);
    assert.strictEqual(r.removed, 1);
    assert.deepStrictEqual(deleted, [], 'foreign fileID must never reach cloud.deleteFile');
    assert.strictEqual(state.papers.p3, undefined);
    const logs = Object.values(state.error_log || {});
    assert.ok(logs.some(x => x.type === 'delPaper_foreign_fileid_skipped'), 'skip must be logged');
  } finally {
    restore();
  }
}

async function testFileDeleteFailureKeepsPaperTraceable() {
  const state = {
    papers: {
      p2: { _id: 'p2', _openid: 'oTEST', exportFileID: 'cloud://env-x/papers/oTEST/p2.pdf' }
    },
    papers_quota: {
      'papers:oTEST': { _id: 'papers:oTEST', _openid: 'oTEST', total: 1 }
    },
    error_log: {}
  };
  const { fn, restore } = await loadDelPaper(state, async () => {
    throw new Error('storage down');
  });
  try {
    const r = await fn.main({ id: 'p2' });
    assert.strictEqual(r.ok, false);
    assert.strictEqual(r.code, 'delete_file_failed');
    assert.ok(state.papers.p2, 'paper must remain so exportFileID can be retried');
    assert.strictEqual(state.papers_quota['papers:oTEST'].total, 1, 'quota must not be refunded if paper was not removed');
    const logs = Object.values(state.error_log || {});
    assert.ok(logs.some(x => x.type === 'delPaper_delete_file_failed' && /p2\.pdf/.test(x.fileIDs || '')), 'failed fileID should be logged');
  } finally {
    restore();
  }
}

(async () => {
  await testDeletesPaperAndRefundsTotal();
  await testFileDeleteFailureKeepsPaperTraceable();
  await testForeignFileIdIsSkippedNotDeleted();
  console.log('delPaper ok');
})().catch(e => { console.error(e); process.exit(1); });
