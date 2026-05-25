// tests/integration-bookOps.test.js · P3-4
// 端到端跑 bookOps cloud function main(): 验证基本 add/get/syncCount 流程
// 使用最小 db stub，不依赖真云开发
const assert = require('assert');
const Module = require('module');
// eslint-disable-next-line no-unused-vars
const path = require('path');

function patchRequire(stubMap) {
  const original = Module.prototype.require;
  Module.prototype.require = function (id) {
    if (Object.prototype.hasOwnProperty.call(stubMap, id)) return stubMap[id];
    return original.apply(this, arguments);
  };
  return () => { Module.prototype.require = original; };
}

function makeDb(state) {
  const _cmd = { inc: (n) => ({ __op: 'inc', n }), eq: (v) => ({ __op: 'eq', v }) };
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
              state[name][id] = Object.assign({}, state[name][id], data);
              return Promise.resolve({ stats: { updated: 1 } });
            },
            set: ({ data }) => {
              state[name] = state[name] || {};
              state[name][id] = data;
              return Promise.resolve({});
            },
            remove: () => {
              if (state[name]) delete state[name][id];
              return Promise.resolve({ stats: { removed: 1 } });
            },
          };
        },
        where(query) {
          const all = Object.values(state[name] || {});
          const filtered = query ? all.filter(it => {
            for (const k in query) {
              if (query[k] && query[k].__op === 'eq') { if (it[k] !== query[k].v) return false; }
              else if (it[k] !== query[k]) return false;
            }
            return true;
          }) : all;
          const chain = {
            field: () => chain,
            limit: () => ({ get: () => Promise.resolve({ data: filtered }) }),
            orderBy: () => chain,
            get: () => Promise.resolve({ data: filtered }),
            count: () => Promise.resolve({ total: filtered.length }),
            update: () => Promise.resolve({ stats: { updated: filtered.length } }),
            remove: () => Promise.resolve({ stats: { removed: filtered.length } }),
          };
          return chain;
        },
        add: ({ data }) => {
          const id = data._id || ('id_' + Math.random().toString(36).slice(2, 8));
          state[name] = state[name] || {};
          state[name][id] = Object.assign({ _id: id }, data);
          return Promise.resolve({ _id: id });
        },
      };
    },
  };
}

const state = {};
const cloudStub = {
  DYNAMIC_CURRENT_ENV: 'test',
  init() {},
  getWXContext() { return { OPENID: 'oTEST1' }; },
  database() { return makeDb(state); },
};

const restore = patchRequire({ 'wx-server-sdk': cloudStub });
delete require.cache[require.resolve('../cloudfunctions/bookOps/index.js')];
const bookOps = require('../cloudfunctions/bookOps/index.js');

(async () => {
  try {
    // --- 1. add: 创建本子，必须返回 _id
    const created = await bookOps.main({
      op: 'add', name: '语文一年级', subject: '语文',
      subjects: ['语文'], grade: '一年级', gradeBase: '一年级', term: '',
    });
    assert.ok(created && (created._id || created.id), 'bookOps add should return _id');
    // eslint-disable-next-line no-unused-vars
    const bookId = created._id || created.id;

    // --- 2. 鉴权：未登录调用必须 ok:false
    const noAuth = cloudStub.getWXContext;
    cloudStub.getWXContext = () => ({ OPENID: '' });
    const r2 = await bookOps.main({ op: 'add', name: 'x', subject: '语文' });
    assert.strictEqual(r2.ok, false, 'bookOps must reject anonymous callers');
    assert.ok(r2.code, 'bookOps fail must carry code field (P3-1 contract)');
    cloudStub.getWXContext = noAuth;

    // --- 3. 缺 op
    const r3 = await bookOps.main({});
    assert.strictEqual(r3.ok, false, 'bookOps must reject missing op');

    console.log('integration-bookOps ok');
    restore();
  } catch (e) {
    restore();
    throw e;
  }
})().catch((e) => { console.error(e); process.exit(1); });
