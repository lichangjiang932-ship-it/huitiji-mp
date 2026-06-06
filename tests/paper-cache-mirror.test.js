// Regression: paperList is a maintained offline mirror, not a stale fallback.
// 精简版（W2-B）：只断言 paper-cache util 自身 + home.js 接线。
// analysis/print/wrong/subject-list 接线由 W2-D 任务负责，对应断言届时再补。
const assert = require('assert');
const fs = require('fs');
const path = require('path');

const root = path.join(__dirname, '..');
const helperPath = path.join(root, 'miniprogram/utils/paper-cache.js');
assert.ok(fs.existsSync(helperPath), 'paper-cache helper should exist');

const storage = {};
global.wx = {
  getStorageSync: (key) => storage[key],
  setStorageSync: (key, value) => { storage[key] = value; },
};

delete require.cache[require.resolve('../miniprogram/utils/paper-cache.js')];
const cache = require('../miniprogram/utils/paper-cache.js');

cache.replace([{ _id: 'p1', title: '卷一' }]);
assert.deepStrictEqual(cache.get().map(p => p._id), ['p1']);

cache.merge([{ _id: 'p2', title: '卷二' }]);
assert.deepStrictEqual(cache.get().map(p => p._id), ['p2', 'p1']);

cache.merge([{ id: 'p2', count: 3 }]);
assert.strictEqual(cache.get()[0].title, '卷二', 'merge should preserve existing fields');
assert.strictEqual(cache.get()[0].count, 3, 'merge should apply fresh fields');

cache.update('p2', { settings: { answer: true } });
assert.deepStrictEqual(cache.get()[0].settings, { answer: true });

cache.remove('p1');
assert.deepStrictEqual(cache.get().map(p => p._id || p.id), ['p2']);

// home.js 接线：成功路径 merge、降级路径读 PaperCache、删除同步 remove。
const read = (p) => fs.readFileSync(path.join(root, p), 'utf8');
const home = read('miniprogram/pages/home/home.js');

assert.ok(/paper-cache/.test(home), 'home should import paper-cache');
assert.ok(/PaperCache\.merge\(p\.data/.test(home),
  'home successful limited paper reads should merge into the cache');
assert.ok(/PaperCache\.get\(\)/.test(home),
  'home offline fallback should read from the cache, not raw storage');
assert.ok(/PaperCache\.remove\(id\)/.test(home),
  'home paper deletion should drop the id from the cache');
assert.ok(!/wx\.getStorageSync\(['"]paperList['"]\)/.test(home),
  'home should no longer read paperList storage directly');

console.log('paper cache mirror ok');
