// clamp.test.js — P1-6: 数值字段边界钳

const assert = require('assert');
const path = require('path');
const C = require(path.join(__dirname, '..', 'cloudfunctions', 'common', 'lib', 'clamp.js'));

// mastery [0, 100]
assert.strictEqual(C.clampField('mastery', -5), 0);
assert.strictEqual(C.clampField('mastery', 999), 100);
assert.strictEqual(C.clampField('mastery', 73), 73);
assert.strictEqual(C.clampField('mastery', '50'), 50);
assert.strictEqual(C.clampField('mastery', 'NaN'), 0);

// practiced [0, 100_000]
assert.strictEqual(C.clampField('practiced', -1), 0);
assert.strictEqual(C.clampField('practiced', 1_000_000), 100_000);
assert.strictEqual(C.clampField('practiced', 42), 42);

// lastPracticeAt: [0, now+86400_000]
const fakeNow = 1_700_000_000_000;
assert.strictEqual(C.clampField('lastPracticeAt', -1, fakeNow), 0);
assert.strictEqual(C.clampField('lastPracticeAt', fakeNow + 86_400_000 + 1, fakeNow), fakeNow + 86_400_000);
assert.strictEqual(C.clampField('lastPracticeAt', fakeNow - 1000, fakeNow), fakeNow - 1000);
// 攻击场景：远未来时间戳应被钳
assert.strictEqual(C.clampField('lastPracticeAt', 9_999_999_999_999, fakeNow), fakeNow + 86_400_000);

// 未知字段 → 直通
assert.strictEqual(C.clampField('unknown', 999), 999);
assert.strictEqual(C.clampField('unknown', 'abc'), 0);

// inc 守卫
assert.strictEqual(C.isIncBlocked('lastPracticeAt'), true);
assert.strictEqual(C.isIncBlocked('practiced'), false);
assert.strictEqual(C.isIncBlocked('mastery'), false);

console.log('clamp ok');
