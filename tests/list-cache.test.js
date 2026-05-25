// tests/list-cache.test.js · D2 wrongs 二级缓存
const assert = require('assert');

// mock wx storage
const storage = {};
global.wx = {
  getStorageSync: (k) => storage[k],
  setStorageSync: (k, v) => { storage[k] = v; },
  removeStorageSync: (k) => { delete storage[k]; },
};

const LC = require('../miniprogram/utils/list-cache.js');

// 1) 基础 set/get
LC.set('wrong', 'k1', [1, 2, 3]);
assert.deepStrictEqual(LC.get('wrong', 'k1'), [1, 2, 3]);

// 2) 过期返回 null
LC.set('wrong', 'kexp', [9], 10);
const future = Date.now() + 1000;
assert.strictEqual(LC.get('wrong', 'kexp', future), null);

// 3) miss 返回 null
assert.strictEqual(LC.get('wrong', 'nope'), null);

// 4) LRU evict: 超 SCOPE_MAX_KEYS 应淘汰最早
const MAX = LC._SCOPE_MAX_KEYS;
for (let i = 0; i < MAX + 3; i++) LC.set('wrong', 'lru-' + i, [i]);
assert.strictEqual(LC.get('wrong', 'lru-0'), null, 'lru-0 应被 evict');
assert.deepStrictEqual(LC.get('wrong', 'lru-' + (MAX + 2)), [MAX + 2], '最后一条应在');

// 5) clear scope 清空
LC.clear('wrong');
assert.strictEqual(LC.get('wrong', 'k1'), null);
assert.strictEqual(LC.get('wrong', 'lru-' + (MAX + 2)), null);

// 6) scope 隔离
LC.set('wrong', 'a', [1]);
LC.set('papers', 'a', [2]);
assert.deepStrictEqual(LC.get('wrong', 'a'), [1]);
assert.deepStrictEqual(LC.get('papers', 'a'), [2]);

// 7) wrong.js 应 require list-cache
const fs = require('fs');
const path = require('path');
const wsrc = fs.readFileSync(path.join(__dirname, '../miniprogram/pages/wrong/wrong.js'), 'utf8');
assert.ok(/require\('\.\.\/\.\.\/utils\/list-cache\.js'\)/.test(wsrc), 'wrong.js 应 require list-cache');
assert.ok(/LC\.set\(/.test(wsrc), 'wrong.js refresh 应 LC.set');
assert.ok(/LC\.get\(/.test(wsrc), 'wrong.js refresh 应 LC.get');

console.log('list-cache ok');
