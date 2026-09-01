// tests/audit4-cf-defense.test.js
// audit4 P1-3 / P1-4 回归：
// 1. delWrong 批量删除应该按 chunk 并发清理 papers 引用（不再 N 次串行）。
// 2. delWrong 在历史脏数据下：owned wrong 的 bookId 指向他人 book 时，
//    books.update 必须靠 _openid 守门挡住，不能让别人的 count 漂移。
// 3. addWrong 给 realBookId += 1 时同样要带 _openid where 守门。
// 本测试聚焦其他行为，关掉全功能 VIP 门禁（vip-gate 急停开关），fake db 无 users 档案
process.env.VIP_GATE_DISABLED = '1';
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

const command = {
  inc: (n) => ({ __op: 'inc', n }),
  in: (arr) => ({ __op: 'in', arr }),
  pull: (v) => ({ __op: 'pull', v }),
  pullAll: (arr) => ({ __op: 'pullAll', arr }),
  gte: (v) => ({ __op: 'gte', v }),
  gt: (v) => ({ __op: 'gt', v }),
  lt: (v) => ({ __op: 'lt', v }),
  or: (queries) => ({ __op: 'or', queries }),
};

function matches(doc, query) {
  if (query && query.__op === 'or') return query.queries.some(q => matches(doc, q));
  for (const k in query) {
    const q = query[k];
    if (q && q.__op === 'in') { if (!q.arr.includes(doc[k])) return false; }
    else if (q && q.__op === 'gte') { if (!(doc[k] >= q.v)) return false; }
    else if (q && q.__op === 'gt') { if (!(doc[k] > q.v)) return false; }
    else if (q && q.__op === 'lt') { if (!(doc[k] < q.v)) return false; }
    else if (Array.isArray(doc[k])) { if (!doc[k].includes(q)) return false; }
    else if (doc[k] !== q) return false;
  }
  return true;
}

function applyPatch(doc, data) {
  const out = { ...doc };
  for (const k in data) {
    const v = data[k];
    if (v && v.__op === 'inc') out[k] = (out[k] || 0) + v.n;
    else if (v && v.__op === 'pull') out[k] = (Array.isArray(out[k]) ? out[k] : []).filter(x => x !== v.v);
    else if (v && v.__op === 'pullAll') out[k] = (Array.isArray(out[k]) ? out[k] : []).filter(x => !v.arr.includes(x));
    else out[k] = v;
  }
  return out;
}

function makeDb(state, opts = {}) {
  const callLog = opts.callLog || [];
  function chainFor(name, query) {
    const c = {
      field: () => c,
      get: () => Promise.resolve({ data: Object.values(state[name] || {}).filter(d => matches(d, query || {})) }),
      count: () => Promise.resolve({ total: Object.values(state[name] || {}).filter(d => matches(d, query || {})).length }),
      update: ({ data }) => {
        callLog.push({ op: 'where_update', collection: name, query: { ...query } });
        let updated = 0;
        state[name] = state[name] || {};
        Object.keys(state[name]).forEach(id => {
          if (matches(state[name][id], query || {})) { state[name][id] = applyPatch(state[name][id], data); updated++; }
        });
        return Promise.resolve({ stats: { updated } });
      },
      remove: () => {
        let removed = 0;
        state[name] = state[name] || {};
        Object.keys(state[name]).forEach(id => {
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
      return {
        doc(id) {
          return {
            get: () => Promise.resolve({ data: (state[name] || {})[id] || null }),
            update: ({ data }) => {
              callLog.push({ op: 'doc_update', collection: name, id });
              state[name] = state[name] || {};
              const cur = state[name][id];
              if (!cur) return Promise.resolve({ stats: { updated: 0 } });
              state[name][id] = applyPatch(cur, data);
              return Promise.resolve({ stats: { updated: 1 } });
            },
            where(q) {
              return {
                update: ({ data }) => {
                  callLog.push({ op: 'doc_where_update', collection: name, id, query: { ...q } });
                  const cur = (state[name] || {})[id];
                  if (!cur || !matches(cur, q)) return Promise.resolve({ stats: { updated: 0 } });
                  state[name][id] = applyPatch(cur, data);
                  return Promise.resolve({ stats: { updated: 1 } });
                }
              };
            }
          };
        },
        where(q) { return chainFor(name, q); },
        add: ({ data }) => {
          state[name] = state[name] || {};
          const id = data._id || `${name}_${Object.keys(state[name]).length + 1}`;
          state[name][id] = { _id: id, ...data };
          return Promise.resolve({ _id: id });
        },
      };
    },
  };
}

async function loadDelWrong(state, callLog) {
  const db = makeDb(state, { callLog });
  const cloudStub = {
    DYNAMIC_CURRENT_ENV: 'test',
    init() {},
    getWXContext() { return { OPENID: 'oTEST' }; },
    database() { return db; },
    deleteFile: async ({ fileList }) => ({ fileList: fileList.map(fileID => ({ fileID, status: 0 })) }),
  };
  const restore = patchRequire({
    'wx-server-sdk': cloudStub,
    './_shared/account-guard': { guardNotDeleting: async () => null, assertNotDeleting: async () => {} },
  });
  delete require.cache[require.resolve('../cloudfunctions/delWrong/index.js')];
  const fn = require('../cloudfunctions/delWrong/index.js');
  return { fn, restore };
}

async function loadAddWrong(state, callLog) {
  const db = makeDb(state, { callLog });
  const cloudStub = {
    DYNAMIC_CURRENT_ENV: 'test',
    init() {},
    getWXContext() { return { OPENID: 'oTEST' }; },
    database() { return db; },
  };
  const restore = patchRequire({
    'wx-server-sdk': cloudStub,
    './_shared/account-guard': { guardNotDeleting: async () => null, assertNotDeleting: async () => {} },
    './_shared/path-guard': { isOwnedPath: () => true, isOwnedPathStrict: () => true },
    './_shared/grade': { normalizeGradeMeta: () => ({ grade: '', gradeBase: '', term: '' }) },
    './_shared/constants': { SUBJECTS: ['数学', '其他'], MAX_WRONGS_PER_USER: 100000 },
    './_shared/text-sec': { sanitize: (v) => String(v || ''), check: async () => ({ ok: true }) },
    './_shared/rate-limit': { allow: async () => true },
  });
  delete require.cache[require.resolve('../cloudfunctions/addWrong/index.js')];
  const fn = require('../cloudfunctions/addWrong/index.js');
  return { fn, restore };
}

// P1-3: 删 120 题应 chunk 并发，期望 papers.update 调用次数 = 120（每 id 一条），
// 但通过 Promise.all 分 3 个 chunk（50+50+20）的 wall-clock 仍是 3 个 round-trip。
// 这里只要断言：批量场景下没有抛错、所有 paper 引用都被清理干净。
async function testBatchDeleteCleansAllPaperRefs() {
  const wrongs = {};
  const ownedIds = [];
  for (let i = 1; i <= 120; i++) {
    const id = 'w' + i;
    wrongs[id] = { _id: id, _openid: 'oTEST', bookId: 'b1', imageFileID: 'cloud://e/wrongs/oTEST/' + id + '.jpg' };
    ownedIds.push(id);
  }
  const state = {
    wrongs,
    papers: {
      p1: { _id: 'p1', _openid: 'oTEST', wrongIds: ownedIds.slice(0, 60), count: 60 },
      p2: { _id: 'p2', _openid: 'oTEST', wrongIds: ownedIds.slice(60), count: 60 },
      p3: { _id: 'p3', _openid: 'oTEST', wrongIds: ['unrelated'], count: 1 },
    },
    books: { b1: { _id: 'b1', _openid: 'oTEST', count: 120 } },
  };
  const callLog = [];
  const { fn, restore } = await loadDelWrong(state, callLog);
  try {
    const r = await fn.main({ ids: ownedIds });
    assert.strictEqual(r.ok, true);
    assert.strictEqual(r.removed, 120, 'all 120 wrongs removed');
    assert.deepStrictEqual(state.papers.p1.wrongIds, [], 'p1 fully pulled');
    assert.deepStrictEqual(state.papers.p2.wrongIds, [], 'p2 fully pulled');
    assert.deepStrictEqual(state.papers.p3.wrongIds, ['unrelated'], 'p3 unrelated untouched');
    assert.strictEqual(state.papers.p1.staleVersion, true);
    assert.strictEqual(state.papers.p2.staleVersion, true);
    assert.strictEqual(state.books.b1.count, 0, 'book count reset to 0');
    // 验证 chunk 实际发生：papers update 调用 = ownedIds.length
    const paperUpdates = callLog.filter(c => c.collection === 'papers' && c.op === 'where_update');
    assert.strictEqual(paperUpdates.length, 120, 'each owned id triggers one paper update');
  } finally { restore(); }
}

// P1-4: 历史脏数据下，owned wrong 的 bookId 指向他人 book。
// delWrong 在 books.update 时必须 _openid 守门 → 他人 book.count 不漂移。
async function testDelWrongBooksUpdateGuardedByOpenid() {
  const state = {
    wrongs: {
      // 当前用户的 wrong，但 bookId 指向他人的 book（历史 migrate bug）
      w1: { _id: 'w1', _openid: 'oTEST', bookId: 'b_victim', imageFileID: '' },
    },
    papers: {},
    books: {
      b_victim: { _id: 'b_victim', _openid: 'oOTHER', count: 999 },
    },
  };
  const callLog = [];
  const { fn, restore } = await loadDelWrong(state, callLog);
  try {
    const r = await fn.main({ id: 'w1' });
    assert.strictEqual(r.ok, true);
    assert.strictEqual(r.removed, 1);
    // 关键断言：他人的 book.count 不应该被改
    assert.strictEqual(state.books.b_victim.count, 999, 'victim book count must NOT drift');
    // 验证调用形态：books 的 update 必须经过 where(_openid) 而不是 doc().update()
    const booksWrites = callLog.filter(c => c.collection === 'books' && (c.op === 'doc_update' || c.op === 'where_update'));
    booksWrites.forEach(c => {
      assert.strictEqual(c.op, 'where_update', 'books.update must use where(...) chain');
      assert.strictEqual(c.query._openid, 'oTEST', 'where must include _openid guard');
    });
  } finally { restore(); }
}

// P1-4: addWrong 同样要带 _openid 守门。
// 上游 b.data._openid 校验先挡了一道，这里测的是「即使上游绕过」count update 也不会写他人本子。
// 直接断言 callLog 形态——addWrong 实际路径走不到他人本子，因为前置 _openid 校验会 return。
// 所以我们改测：addWrong 给自己的 book 写 +1 时，update 必须是 where 形式带 _openid。
async function testAddWrongBookCountUpdateUsesOpenidWhere() {
  const state = {
    wrongs: {},
    books: { b_self: { _id: 'b_self', _openid: 'oTEST', count: 0, subject: '数学' } },
  };
  const callLog = [];
  const { fn, restore } = await loadAddWrong(state, callLog);
  try {
    const r = await fn.main({
      bookId: 'b_self',
      subject: '数学',
      imageFileID: 'cloud://e/wrongs/oTEST/a.jpg',
      title: '题目',
    });
    assert.strictEqual(r.ok, true, 'add ok: ' + JSON.stringify(r));
    assert.strictEqual(state.books.b_self.count, 1, 'self book count incremented');
    // 关键：count +1 必须走 where(_openid) 而不是裸 doc().update()
    const booksWrites = callLog.filter(c => c.collection === 'books' && (c.op === 'doc_update' || c.op === 'where_update'));
    const incWrites = booksWrites.filter(c => c.op === 'where_update' || c.op === 'doc_update');
    assert.ok(incWrites.length >= 1, 'at least one books.update happened');
    incWrites.forEach(c => {
      // 跳过纯读，只看写
      if (c.op === 'doc_update') {
        assert.fail('books.update must NOT use bare doc().update(); use where({_id, _openid}).update()');
      }
      if (c.op === 'where_update') {
        assert.strictEqual(c.query._openid, 'oTEST', 'books.where must include _openid');
      }
    });
  } finally { restore(); }
}

(async () => {
  await testBatchDeleteCleansAllPaperRefs();
  await testDelWrongBooksUpdateGuardedByOpenid();
  await testAddWrongBookCountUpdateUsesOpenidWhere();
  console.log('audit4-cf-defense ok');
})().catch(e => { console.error(e); process.exit(1); });
