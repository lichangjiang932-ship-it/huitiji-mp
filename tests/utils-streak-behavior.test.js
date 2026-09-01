// streak 真实行为测试：连续打卡的续接/断签/幂等 + 脏数据归一化
const assert = require('assert');
const { withWx } = require('./helpers/wx-mock.js');

const MOD = 'utils/streak.js';
const KEY = 'streak';

function dayKey(offset) {
  const d = new Date();
  d.setDate(d.getDate() + (offset || 0));
  const p = n => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

// 1) 脏数据归一化：badges/subjects 缺失或类型错，不应让 getStreak 抛
withWx({}, (S, wx) => {
  wx.__storage[KEY] = { currentStreak: 3, badges: 'not-an-array' };
  const s = S.getStreak();
  assert.strictEqual(s.currentStreak, 3);
  assert.deepStrictEqual(s.badges, [], 'badges 非数组应归一化为 []');
  assert.deepStrictEqual(s.subjects, [], 'subjects 缺失应归一化为 []');
}, MOD);

// 2) 空 storage 起步：全 0，不抛
withWx({}, (S) => {
  const s = S.getStreak();
  assert.strictEqual(s.currentStreak, 0);
  assert.strictEqual(s.longestStreak, 0);
  assert.deepStrictEqual(s.badges, []);
}, MOD);

// 3) 昨天来过 → 今天打卡续接 +1
withWx({}, (S, wx) => {
  wx.__storage[KEY] = { currentStreak: 4, longestStreak: 4, lastActiveDate: dayKey(-1), badges: [], subjects: [] };
  const s = S.dailyCheckin();
  assert.strictEqual(s.currentStreak, 5, '昨天来过应续接为 5');
  assert.strictEqual(s.lastActiveDate, dayKey(0));
}, MOD);

// 4) 断签（前天来过）→ 归 1
withWx({}, (S, wx) => {
  wx.__storage[KEY] = { currentStreak: 9, longestStreak: 9, lastActiveDate: dayKey(-3), badges: [], subjects: [] };
  const s = S.dailyCheckin();
  assert.strictEqual(s.currentStreak, 1, '断签应重置为 1');
  assert.strictEqual(s.longestStreak, 9, '最长记录不应被断签抹掉');
}, MOD);

// 5) 同日重复打卡幂等
withWx({}, (S, wx) => {
  wx.__storage[KEY] = { currentStreak: 2, longestStreak: 2, lastActiveDate: dayKey(0), badges: [], subjects: [] };
  assert.strictEqual(S.dailyCheckin().currentStreak, 2, '今天已打卡应幂等');
  assert.strictEqual(S.dailyCheckin().currentStreak, 2, '再调一次仍幂等');
}, MOD);

// 6) longestStreak 随 currentStreak 抬升
withWx({}, (S, wx) => {
  wx.__storage[KEY] = { currentStreak: 6, longestStreak: 6, lastActiveDate: dayKey(-1), badges: [], subjects: [] };
  assert.strictEqual(S.dailyCheckin().longestStreak, 7, '刷新纪录时 longestStreak 应跟进');
}, MOD);

// 7) storage 读异常不应让 getStreak 抛（首页 onShow 依赖它）
withWx({ getStorageSync: () => { throw new Error('boom'); } }, (S) => {
  assert.strictEqual(S.getStreak().currentStreak, 0, 'storage 异常应降级为 0 而不是抛');
}, MOD);

console.log('utils streak behavior ok');
