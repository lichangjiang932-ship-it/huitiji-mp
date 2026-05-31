// audit4 P2-6 + Lens 2: recordSubject 累计 5 个学科应自动解锁 allRounder。
const assert = require('assert');

const storage = {};
const toastCalls = [];

global.wx = {
  getStorageSync: (k) => storage[k],
  setStorageSync: (k, v) => { storage[k] = v; },
  removeStorageSync: (k) => { delete storage[k]; },
  showToast: (opts) => { toastCalls.push(opts); },
  vibrateShort: () => {},
};

const Streak = require('../miniprogram/utils/streak.js');

delete storage.streak;

// 4 个学科 — 不应触发
['语文', '数学', '英语', '物理'].forEach(s => Streak.recordSubject(s));
let st = Streak.getStreak();
assert.strictEqual(st.subjects.length, 4, '应累计 4 个学科');
assert.ok(!st.badges.includes('allRounder'), '不足 5 个不应解锁 allRounder');

// 重复学科不计
Streak.recordSubject('数学');
st = Streak.getStreak();
assert.strictEqual(st.subjects.length, 4, '重复学科不应再计');

// 空学科被忽略
Streak.recordSubject('');
Streak.recordSubject(null);
st = Streak.getStreak();
assert.strictEqual(st.subjects.length, 4, '空学科应被忽略');

// 第 5 个学科 — 应触发 allRounder
Streak.recordSubject('化学');
st = Streak.getStreak();
assert.strictEqual(st.subjects.length, 5, '应累计 5 个学科');
assert.ok(st.badges.includes('allRounder'), '满 5 学科应解锁 allRounder');

// 第 6 个学科 — allRounder 已解锁，unlock 内部幂等
Streak.recordSubject('生物');
st = Streak.getStreak();
assert.strictEqual(st.badges.filter(b => b === 'allRounder').length, 1, 'allRounder 应只解锁一次');

console.log('audit4 streak subject allRounder ok');
