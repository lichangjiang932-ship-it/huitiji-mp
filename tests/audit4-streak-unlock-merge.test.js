// audit4 P2-2: streak.unlock 并发解锁应合并 toast/震动到下一 tick。
// 历史教训：原本每解锁一个徽章立刻 showToast+vibrateShort，
// 同步链路连解 3 个会被微信后写覆盖，用户只看到最后一个 + 三次震动。
const assert = require('assert');

const storage = {};
const toastCalls = [];
const vibrateCalls = [];

global.wx = {
  getStorageSync: (k) => storage[k],
  setStorageSync: (k, v) => { storage[k] = v; },
  removeStorageSync: (k) => { delete storage[k]; },
  showToast: (opts) => { toastCalls.push(opts); },
  vibrateShort: (opts) => { vibrateCalls.push(opts); },
  // 故意不暴露 nextTick，让 streak 走 setTimeout(0) 兜底分支，方便 await 同步
};

const Streak = require('../miniprogram/utils/streak.js');

// 清空旧数据
delete storage.streak;

// 同步链路连解 3 个徽章
const a = Streak.unlock('firstWrong');
const b = Streak.unlock('composer');
const c = Streak.unlock('allRounder');
assert.strictEqual(a, true, 'firstWrong 首次应返回 true');
assert.strictEqual(b, true, 'composer 首次应返回 true');
assert.strictEqual(c, true, 'allRounder 首次应返回 true');

// 此时 toast/震动应尚未发生（在下一 tick 合并）
assert.strictEqual(toastCalls.length, 0, '同步阶段不应弹 toast');
assert.strictEqual(vibrateCalls.length, 0, '同步阶段不应震动');

// 等下一 tick flush
setTimeout(() => {
  try {
    assert.strictEqual(toastCalls.length, 1, '3 个徽章只应弹 1 条合并 toast');
    assert.ok(/解锁 3 个成就/.test(toastCalls[0].title), 'toast 应包含「解锁 3 个成就」');
    assert.ok(/初次录入/.test(toastCalls[0].title), 'toast 应含徽章 1 中文名');
    assert.ok(/组卷达人/.test(toastCalls[0].title), 'toast 应含徽章 2 中文名');
    assert.ok(/全科覆盖/.test(toastCalls[0].title), 'toast 应含徽章 3 中文名');
    assert.strictEqual(vibrateCalls.length, 1, '3 个徽章只应震动 1 次');

    // 已解锁的徽章再次 unlock 应返回 false 且不入队
    const dup = Streak.unlock('firstWrong');
    assert.strictEqual(dup, false, '重复 unlock 应返回 false');

    setTimeout(() => {
      try {
        assert.strictEqual(toastCalls.length, 1, '重复 unlock 不应再弹 toast');
        console.log('audit4 streak unlock merge ok');
      } catch (e) {
        console.error(e);
        process.exit(1);
      }
    }, 10);
  } catch (e) {
    console.error(e);
    process.exit(1);
  }
}, 10);
