// tests/helpers/fake-collection.js
//
// 云数据库 collection 的**符合真实 SDK 语义**的内存替身。
//
// 为什么需要它（2026-09）：
//   项目里多处「条件原子更新」原先写成 `.doc(key).where(cond).update(...)`，而
//   `@cloudbase/database` 的 DocumentReference **没有 where**（where 在 Query 上）。
//   一旦运行时也不支持，异常会被 `.catch(()=>{})` 吞掉 → 配额/退款静默失效。
//   把实现统一改成官方支持的 `collection.where({_id, ...cond}).update()` 之后，
//   一批测试的 mock 挂了 —— 因为它们的 mock 恰好就是照着那个**有问题的**链式形态搭的：
//   `collection().doc()` 上挂了 `where`，`collection()` 上反而没有。mock 把真实 API 的
//   错误形状固化了下来，所以实现改对了、测试却红。这个 helper 就是为了让 mock 从此
//   与真实 SDK 同形：条件更新挂在 collection 上，doc 只做 get/set/update/remove。
//
// 支持的条件算子：__op 为 'lt' / 'gt' / 'gte' / 'lte' / 'eq' / 'in'（与项目里 _.lt/_.in 等同形）。
// update 语义与 TCB 一致：条件不满足时返回 { stats: { updated: 0 } }，命中才应用并返回 updated:1。

function matchCond(value, cond) {
  if (cond && typeof cond === 'object' && cond.__op) {
    switch (cond.__op) {
      case 'lt': return typeof value === 'number' && value < cond.n;
      case 'gt': return typeof value === 'number' && value > cond.n;
      case 'gte': return typeof value === 'number' && value >= cond.n;
      case 'lte': return typeof value === 'number' && value <= cond.n;
      case 'eq': return value === cond.n;
      case 'in': return Array.isArray(cond.arr) && cond.arr.includes(value);
      default: return false;
    }
  }
  return value === cond;
}

function applyData(doc, data) {
  Object.keys(data || {}).forEach((k) => {
    const v = data[k];
    if (v && typeof v === 'object' && v.__op === 'inc') doc[k] = (doc[k] || 0) + v.n;
    else doc[k] = v;
  });
  return doc;
}

// 建一个「集合」替身。docs 为 { [id]: docObject }，直接在外部读写以便断言。
// 额外可选：onAdd/onSet/onUpdate 回调，用于断言写入的 docId / data。
function fakeCollection(name, docs = {}, hooks = {}) {
  const store = docs;

  function query(cond) {
    // 2026-09 审计修正：remove/count 原先忽略 where 条件（remove 全删且恒返 removed:1），
    // 与真实 SDK 语义相反——复用到删/计数场景会把错误形状固化下来。
    const matchIds = () => Object.keys(store).filter((id) => {
      const doc = store[id];
      if (!doc) return false;
      // { _id: x } 与 { 字段: 条件 } 混在同一个 where 里，逐键判断
      return Object.keys(cond || {}).every((k) => (k === '_id' ? id === cond[k] : matchCond(doc[k], cond[k])));
    });
    return {
      update: ({ data }) => {
        const matches = matchIds();
        if (!matches.length) return Promise.resolve({ stats: { updated: 0 } });
        matches.forEach((id) => applyData(store[id], data));
        if (hooks.onUpdate) hooks.onUpdate({ name, cond, data, ids: matches });
        return Promise.resolve({ stats: { updated: matches.length } });
      },
      get: () => Promise.resolve({ data: matchIds().map((id) => store[id]) }),
      count: () => Promise.resolve({ total: matchIds().length }),
      remove: () => {
        const matches = matchIds();
        matches.forEach((id) => { delete store[id]; });
        return Promise.resolve({ stats: { removed: matches.length } });
      }
    };
  }

  return {
    name,
    /** 直接读底层 store，便于测试断言（例：断言 count 未被重置） */
    _store: store,
    where: (cond) => query(cond),
    add: ({ data }) => {
      const id = (data && data._id) || `auto_${Object.keys(store).length + 1}`;
      store[id] = { _id: id, ...data };
      if (hooks.onAdd) hooks.onAdd({ name, id, data });
      return Promise.resolve({ _id: id });
    },
    doc: (id) => ({
      get: () => Promise.resolve(store[id] ? { data: store[id] } : null),
      set: ({ data }) => {
        store[id] = { _id: id, ...data };
        if (hooks.onSet) hooks.onSet({ name, id, data });
        return Promise.resolve({});
      },
      update: ({ data }) => {
        if (!store[id]) return Promise.resolve({ stats: { updated: 0 } });
        applyData(store[id], data);
        if (hooks.onUpdate) hooks.onUpdate({ name, cond: { _id: id }, data, ids: [id] });
        return Promise.resolve({ stats: { updated: 1 } });
      },
      remove: () => { delete store[id]; return Promise.resolve({ stats: { removed: 1 } }); }
    }),
    count: () => Promise.resolve({ total: Object.keys(store).length }),
    get: () => Promise.resolve({ data: Object.keys(store).map((id) => store[id]) })
  };
}

// 常用 command 替身（与项目 _.lt/_.gt/_.inc/_.in 同形）
const fakeCommand = {
  inc: (n) => ({ __op: 'inc', n }),
  lt: (n) => ({ __op: 'lt', n }),
  gt: (n) => ({ __op: 'gt', n }),
  gte: (n) => ({ __op: 'gte', n }),
  lte: (n) => ({ __op: 'lte', n }),
  eq: (n) => ({ __op: 'eq', n }),
  in: (arr) => ({ __op: 'in', arr })
};

module.exports = { fakeCollection, fakeCommand, matchCond, applyData };
