// tests/utils-perf.test.js · Batch B3
// utils/perf.js: 测 report 聚合 + clear 重置。
// 需要 mock wx.* 全局（perf.js 顶部直接调 getAccountInfoSync / getStorageSync）。

const assert = require('assert');
// eslint-disable-next-line no-unused-vars
const Module = require('module');
const path = require('path');

// mock wx 全局
const storage = {};
global.wx = {
  getStorageSync: (k) => storage[k] || null,
  setStorageSync: (k, v) => { storage[k] = v; },
  setStorage: ({ key, data }) => { storage[key] = data; },
  removeStorageSync: (k) => { delete storage[k]; },
  getAccountInfoSync: () => ({ miniProgram: { envVersion: 'develop' } }),
  cloud: {}
};

// 清缓存确保拿到新副本（防止其他 test 文件 require 过同模块污染）
const perfPath = require.resolve(path.join(__dirname, '..', 'miniprogram', 'utils', 'perf.js'));
delete require.cache[perfPath];
const perf = require(perfPath);

// report 在无数据时返空数组
(function reportEmpty() {
  perf.clear();
  assert.deepStrictEqual(perf.report(), []);
})();

// 注入 storage 模拟历史数据，验证聚合
(function reportAggregation() {
  perf.clear();
  storage.__perf = [
    { kind: 'rpc', name: 'addWrong', ms: 100, t: 1 },
    { kind: 'rpc', name: 'addWrong', ms: 200, t: 2 },
    { kind: 'rpc', name: 'addWrong', ms: 300, t: 3 },
    { kind: 'rpc', name: 'listMine', ms: 50, t: 4 },
    { kind: 'storage-sync', name: 'token', ms: 5, t: 5 }
  ];
  const rs = perf.report();
  const byKey = Object.fromEntries(rs.map(r => [r.key, r]));

  assert.strictEqual(byKey['rpc:addWrong'].count, 3);
  assert.strictEqual(byKey['rpc:addWrong'].avg, 200, '(100+200+300)/3 = 200');
  assert.strictEqual(byKey['rpc:addWrong'].max, 300);
  assert.ok(byKey['rpc:addWrong'].p95 >= 200, 'p95 应 >= 200');

  assert.strictEqual(byKey['rpc:listMine'].count, 1);
  assert.strictEqual(byKey['rpc:listMine'].avg, 50);

  // 排序：avg 大的在前
  assert.strictEqual(rs[0].key, 'rpc:addWrong');
})();

// mark 返回闭包计时器（耗时类型 'task'）
(function markReturnsCloser() {
  const stop = perf.mark('test-task');
  assert.strictEqual(typeof stop, 'function');
  stop(); // 不抛错即可
})();

// clear 清空 storage
(function clearWipes() {
  storage.__perf = [{ kind: 'x', name: 'y', ms: 1, t: 1 }];
  perf.clear();
  assert.strictEqual(storage.__perf, undefined, 'clear 应删 storage key');
  assert.deepStrictEqual(perf.report(), []);
})();

console.log('utils-perf ok');
