// paper-cache 真实行为测试（统一 wx harness，非源码字符串断言）
// 覆盖：去重、合并保序、封顶 MAX_LEN、update/remove、storage 异常降级
const assert = require('assert');
const { withWx } = require('./helpers/wx-mock.js');

const MOD = 'utils/paper-cache.js';

// 1) replace：按 _id 去重，保持首次出现顺序
withWx({}, (PC) => {
  const out = PC.replace([
    { _id: 'p1', name: 'A' },
    { _id: 'p2', name: 'B' },
    { _id: 'p1', name: 'A-dup' },
    { name: '无 id 应丢弃' }
  ]);
  assert.deepStrictEqual(out.map(p => p._id), ['p1', 'p2'], 'replace 应去重且丢弃无 id 项');
  assert.strictEqual(out[0].name, 'A', '重复 id 保留首次出现的对象');
}, MOD);

// 2) replace 封顶 MAX_LEN
withWx({}, (PC) => {
  const big = Array.from({ length: PC.MAX_LEN + 50 }, (_, i) => ({ _id: 'x' + i }));
  assert.strictEqual(PC.replace(big).length, PC.MAX_LEN, '应截断到 MAX_LEN');
}, MOD);

// 3) merge：新数据在前、字段浅合并、老数据保留在后
withWx({}, (PC) => {
  PC.replace([{ _id: 'a', name: 'A', keep: 1 }, { _id: 'b', name: 'B' }]);
  const out = PC.merge([{ _id: 'b', name: 'B2' }, { _id: 'c', name: 'C' }]);
  assert.deepStrictEqual(out.map(p => p._id), ['b', 'c', 'a'], '新鲜条目在前，未涉及的老条目在后');
  assert.strictEqual(out[0].name, 'B2', 'merge 应覆盖同名字段');
  const a = out.find(p => p._id === 'a');
  assert.strictEqual(a.keep, 1, '未涉及条目应原样保留');
}, MOD);

// 4) update：只改命中项，返回全量
withWx({}, (PC) => {
  PC.replace([{ _id: 'a', n: 1 }, { _id: 'b', n: 2 }]);
  const out = PC.update('b', { n: 99 });
  assert.strictEqual(out.find(p => p._id === 'b').n, 99);
  assert.strictEqual(out.find(p => p._id === 'a').n, 1, '未命中项不应被改');
  // 非法入参不应破坏缓存
  assert.strictEqual(PC.update('', { n: 0 }).length, 2);
  assert.strictEqual(PC.update('a', null).length, 2);
}, MOD);

// 5) remove
withWx({}, (PC) => {
  PC.replace([{ _id: 'a' }, { _id: 'b' }]);
  assert.deepStrictEqual(PC.remove('a').map(p => p._id), ['b']);
  assert.strictEqual(PC.remove('').length, 1, '空 id 不应误删');
}, MOD);

// 6) storage 读异常 → get 返回空数组而不是抛
withWx({ getStorageSync: () => { throw new Error('storage boom'); } }, (PC) => {
  assert.deepStrictEqual(PC.get(), [], 'storage 异常应降级为空数组');
}, MOD);

// 7) storage 里是脏数据（非数组）→ 视为空
withWx({ getStorageSync: () => ({ not: 'an array' }) }, (PC) => {
  assert.deepStrictEqual(PC.get(), [], '非数组应视为空');
}, MOD);

console.log('utils paper-cache behavior ok');
