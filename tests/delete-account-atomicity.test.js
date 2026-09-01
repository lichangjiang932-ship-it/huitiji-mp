// tests/delete-account-atomicity.test.js
// 行为测试：deleteAccount 的原子性 / 可续跑。
// 三个问题：
//   1. deleteBatch 跑满 maxLoop 就静默 return —— 数据没删完却报 ok:true，
//      用户以为注销完成、数据其实还在。现在要汇总成 delete_incomplete。
//   2. 墓碑（consent_tombstones，存 trialEndAt 防试用重置）原来写在删 users 之后 ——
//      中间挂掉就是 users 已删、墓碑没落 → 重新进小程序视为新用户，3 天试用无限白嫖。
//      现在必须先墓碑后删 users。
//   3. 中途失败必须可重试续跑，不能留下半删状态且无法恢复。
const assert = require('assert');
const Module = require('module');
const path = require('path');

const DA = path.join(__dirname, '..', 'cloudfunctions', 'deleteAccount', 'index.js');

function patchRequire(stubMap) {
  const original = Module.prototype.require;
  Module.prototype.require = function (id) {
    if (Object.prototype.hasOwnProperty.call(stubMap, id)) return stubMap[id];
    return original.apply(this, arguments);
  };
  return () => { Module.prototype.require = original; };
}

// rows: { collectionName: [docs] }；hooks 可注入失败
function load(rows, hooks = {}) {
  const order = [];   // 记录关键写操作顺序，用来断言「墓碑先于删 users」
  const store = JSON.parse(JSON.stringify(rows || {}));
  store.users = store.users || [{ _id: 'U1', _openid: 'oA', trialEndAt: 1800000000000 }];
  store.consent_tombstones = store.consent_tombstones || [];

  const _ = {
    neq: (v) => ({ __op: 'neq', v }),
    in: (arr) => ({ __op: 'in', arr }),
    lt: (v) => ({ __op: 'lt', v })
  };

  const match = (row, w) => Object.keys(w || {}).every(k => {
    const c = w[k];
    if (c && c.__op === 'neq') return row[k] !== c.v;
    if (c && c.__op === 'in') return c.arr.indexOf(row[k]) >= 0;
    if (c && c.regexp !== undefined) return new RegExp(c.regexp).test(String(row[k] || ''));
    return row[k] === c;
  });

  const db = {
    command: _,
    serverDate: () => new Date(),
    RegExp: (o) => ({ regexp: o.regexp }),
    collection(name) {
      const rowsOf = () => (store[name] = store[name] || []);
      const sel = (w) => rowsOf().filter(r => match(r, w));
      return {
        add: ({ data }) => {
          if (name === 'consent_tombstones') order.push('tombstone.add');
          rowsOf().push({ _id: 'gen' + Math.random(), ...data });
          return Promise.resolve({});
        },
        doc: (id) => ({
          get: () => Promise.resolve({ data: rowsOf().find(r => r._id === id) || null }),
          update: ({ data }) => {
            if (name === 'consent_tombstones') order.push('tombstone.update');
            const r = rowsOf().find(x => x._id === id);
            if (r) Object.assign(r, data);
            return Promise.resolve({ stats: { updated: r ? 1 : 0 } });
          },
          remove: () => {
            if (name === 'users') order.push('users.remove');
            store[name] = rowsOf().filter(r => r._id !== id);
            return Promise.resolve({ stats: { removed: 1 } });
          }
        }),
        where(w) {
          if (name === 'consent_tombstones' && hooks.failTombstone) {
            return { limit: () => ({ get: () => Promise.reject(new Error('tombstone read fail')) }) };
          }
          return {
            field: () => ({
              skip: () => ({ limit: () => ({ get: () => Promise.resolve({ data: [] }) }) }),
              limit: () => ({ get: () => Promise.resolve({ data: sel(w) }) }),
              get: () => Promise.resolve({ data: sel(w) })
            }),
            limit: () => ({ get: () => Promise.resolve({ data: sel(w) }) }),
            skip: () => ({ limit: () => ({ get: () => Promise.resolve({ data: [] }) }) }),
            get: () => Promise.resolve({ data: sel(w) }),
            update: ({ data }) => {
              const hits = sel(w);
              hits.forEach(r => Object.assign(r, data));
              return Promise.resolve({ stats: { updated: hits.length } });
            },
            remove: () => {
              const hits = sel(w);
              if (hooks.neverDelete && hooks.neverDelete === name) {
                // 模拟「删不动」：每轮都还有残留 → 跑满 maxLoop 触发 truncated
                return Promise.resolve({ stats: { removed: 0 } });
              }
              store[name] = rowsOf().filter(r => hits.indexOf(r) < 0);
              return Promise.resolve({ stats: { removed: hits.length } });
            }
          };
        }
      };
    }
  };

  const restore = patchRequire({
    'wx-server-sdk': {
      DYNAMIC_CURRENT_ENV: 'test', init() {},
      getWXContext() { return { OPENID: 'oA' }; },
      database() { return db; },
      deleteFile: async () => ({ fileList: [] })
    },
    './_shared/rate-limit': { allow: async () => true }
  });
  delete require.cache[require.resolve(DA)];
  const mod = require(DA);
  restore();
  return { mod, store, order };
}

// 正常路径：删干净 + ok
async function testHappyPath() {
  const { mod, store } = load({
    wrongs: [{ _id: 'w1', _openid: 'oA' }, { _id: 'w2', _openid: 'oA' }],
    books: [{ _id: 'b1', _openid: 'oA' }]
  });
  const r = await mod.main({});
  assert.strictEqual(r.ok, true, `期望注销成功，实际 ${JSON.stringify(r)}`);
  assert.strictEqual((store.wrongs || []).length, 0, '业务数据应删净');
  assert.strictEqual((store.users || []).length, 0, 'users 档案应删除');
}

// 墓碑必须先于删 users —— 否则中途挂掉 = 试用重置白嫖
async function testTombstoneBeforeUsersDelete() {
  const { mod, store, order } = load({});
  const r = await mod.main({});
  assert.strictEqual(r.ok, true);
  const tomb = order.findIndex(x => x.indexOf('tombstone') === 0);
  const del = order.indexOf('users.remove');
  assert.ok(tomb >= 0, '必须写墓碑保留 trialEndAt');
  assert.ok(del >= 0, 'users 必须被删');
  assert.ok(tomb < del, '墓碑必须先于删 users：反过来则中途失败会导致 3 天试用无限重置');
  assert.strictEqual(store.consent_tombstones[0].trialEndAt, 1800000000000,
    '墓碑只保留反滥用所需的 trialEndAt');
}

// 墓碑写失败 → 必须中止，绝不继续删 users
async function testTombstoneFailureAborts() {
  const { mod, store, order } = load({}, { failTombstone: true });
  const r = await mod.main({});
  assert.strictEqual(r.ok, false);
  assert.strictEqual(r.code, 'delete_incomplete', '墓碑失败应报 delete_incomplete 让用户重试');
  assert.strictEqual(order.indexOf('users.remove'), -1,
    '墓碑没落地就删 users = 放行试用重置，必须中止');
  assert.strictEqual((store.users || []).length, 1, 'users 仍在，重试可续跑');
  assert.strictEqual(store.users[0].deleting, true, '锁保持 deleting:true（10min TTL 会兜底释锁）');
}

// deleteBatch 跑满 maxLoop（删不动）→ 不得谎报成功
async function testTruncationReported() {
  const { mod } = load({
    wrongs: [{ _id: 'w1', _openid: 'oA' }]
  }, { neverDelete: 'wrongs' });
  const r = await mod.main({});
  assert.strictEqual(r.ok, false, '数据没删完不得报成功');
  assert.strictEqual(r.code, 'delete_incomplete');
  assert.ok(Array.isArray(r.truncated) && r.truncated.indexOf('wrongs') >= 0,
    '应指明哪个集合没删完，便于排障');
  assert.ok(r.detail && /再次|重试/.test(r.detail), 'detail 需引导用户再跑一次');
}

// 幂等：重复注销不应报错崩溃（第二次因锁返回 already_deleting）
async function testSecondCallIsGuarded() {
  const { mod, store } = load({});
  await mod.main({});
  // users 已删，第二次进来会新建占位 doc 拿锁并把剩余正物清一遍，不得抛异常
  const r2 = await mod.main({});
  assert.ok(r2 && typeof r2.ok === 'boolean', '重复注销必须返回结构化结果而非抛异常');
  assert.strictEqual((store.users || []).length, 0, '重跑后 users 仍为空');
}

(async () => {
  await testHappyPath();
  await testTombstoneBeforeUsersDelete();
  await testTombstoneFailureAborts();
  await testTruncationReported();
  await testSecondCallIsGuarded();
  console.log('deleteAccount atomicity ok');
})().catch(e => { console.error(e); process.exit(1); });
