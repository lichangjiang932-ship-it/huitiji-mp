// Regression: paperList is a maintained offline mirror, not a stale fallback.
// （W2-D 完整版：覆盖 5 个文件的镜像断言）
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

// 5 文件接线断言
const read = (p) => fs.readFileSync(path.join(root, p), 'utf8');
const home = read('miniprogram/pages/home/home.js');
const analysis = read('miniprogram/packageTool/analysis/analysis.js');
const print = read('miniprogram/packageTool/print/print.js');
const wrong = read('miniprogram/pages/wrong/wrong.js');
const subjectList = read('miniprogram/packageTool/subject-list/subject-list.js');

[home, analysis, print, wrong, subjectList].forEach((src, index) => {
  assert.ok(/paper-cache/.test(src),
    `paper cache should be imported in file #${index + 1}`);
});

assert.ok(/PaperCache\.merge\(p\.data/.test(home),
  'home successful limited paper reads should merge into the cache');
assert.ok(/PaperCache\.get\(\)/.test(home),
  'home offline fallback should read from the cache, not raw storage');
assert.ok(/PaperCache\.remove\(id\)/.test(home),
  'home paper deletion should drop the id from the cache');
assert.ok(!/wx\.getStorageSync\(['"]paperList['"]\)/.test(home),
  'home should no longer read paperList storage directly');

assert.ok(/PaperCache\.(replace|merge)\(papers/.test(analysis),
  'analysis successful paper reads should update the cache');
assert.ok(/PaperCache\.merge\(\[paper\]\)/.test(print),
  'print successful single-paper reads should merge into the cache');
assert.ok(/PaperCache\.merge\(\[\{[\s\S]{0,240}_id:\s*paperId/.test(wrong),
  'successful compose should add the real paper ID to the cache');
assert.ok(/if \(isPaper\) PaperCache\.merge\(rows/.test(subjectList),
  'subject paper reads should merge into the cache');

console.log('paper cache mirror ok');
