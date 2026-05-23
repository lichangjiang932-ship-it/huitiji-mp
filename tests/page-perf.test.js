const assert = require('assert');

const { stableId, makeRefreshKey, shouldSkipRefresh } = require('../miniprogram/utils/page-perf.js');

assert.strictEqual(stableId({ _id: 'cloud-id', id: 'local-id' }), 'cloud-id');
assert.strictEqual(stableId({ id: 42 }), '42');
assert.strictEqual(stableId(null), '');

assert.strictEqual(
  makeRefreshKey({ page: 'wrong', subject: '数学', grade: '七年级上' }),
  'grade=七年级上&page=wrong&subject=数学'
);
assert.strictEqual(
  makeRefreshKey({ subject: '数学', page: 'wrong', grade: '七年级上' }),
  'grade=七年级上&page=wrong&subject=数学'
);

assert.strictEqual(
  shouldSkipRefresh({ key: 'a', at: 1000, hasData: true }, 'a', 7000, 10000),
  true
);
assert.strictEqual(
  shouldSkipRefresh({ key: 'a', at: 1000, hasData: true }, 'a', 12000, 10000),
  false
);
assert.strictEqual(
  shouldSkipRefresh({ key: 'a', at: 1000, hasData: false }, 'a', 7000, 10000),
  false
);
assert.strictEqual(
  shouldSkipRefresh({ key: 'a', at: 1000, hasData: true }, 'b', 7000, 10000),
  false
);

console.log('page perf helpers ok');
