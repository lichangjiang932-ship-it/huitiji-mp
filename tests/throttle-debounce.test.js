// tests/throttle-debounce.test.js
// 验证 utils/throttle.js 的 debounce / throttle 行为：
//   - debounce：连续调用只在最后一次后执行一次，用最后一次参数
//   - debounce.cancel：清除待执行定时器，不再触发
//   - debounce.flush：立即执行待执行的那次并清定时器
//   - throttle：首次立即执行（前沿），随后每 wait 至多一次，末尾补一次
//   - throttle.cancel：清除尾随定时器
//   - this 绑定：debounce/throttle 应保留调用时的 this
// 用真实定时器 + 小 wait（20~30ms）保证快且不 flaky。

const assert = require('assert');
const path = require('path');

const { debounce, throttle } = require(
  path.resolve(__dirname, '..', 'miniprogram', 'utils', 'throttle.js')
);

const sleep = (ms) => new Promise(r => setTimeout(r, ms));

(async () => {
  // 1) debounce：连续调用只执行一次，用最后一次参数
  {
    let calls = 0;
    let lastArg = null;
    const d = debounce((x) => { calls++; lastArg = x; }, 20);
    d(1); d(2); d(3);
    assert.strictEqual(calls, 0, 'wait 内不应执行');
    await sleep(40);
    assert.strictEqual(calls, 1, '只执行一次');
    assert.strictEqual(lastArg, 3, '用最后一次参数');
  }

  // 2) debounce.cancel：取消后不再执行
  {
    let calls = 0;
    const d = debounce(() => { calls++; }, 20);
    d();
    d.cancel();
    await sleep(40);
    assert.strictEqual(calls, 0, 'cancel 后不应执行');
  }

  // 3) debounce.flush：立即执行待执行的那次，且之后不再重复触发
  {
    let calls = 0;
    let lastArg = null;
    const d = debounce((x) => { calls++; lastArg = x; }, 20);
    d(1); d(2);
    assert.strictEqual(calls, 0, 'flush 前不应执行');
    d.flush();
    assert.strictEqual(calls, 1, 'flush 立即执行');
    assert.strictEqual(lastArg, 2, 'flush 用最后一次参数');
    await sleep(40);
    assert.strictEqual(calls, 1, 'flush 后定时器已清，不再执行');
  }

  // 4) throttle：首次立即执行（前沿），无后续调用时不应有尾随
  {
    let calls = 0;
    const t = throttle(() => { calls++; }, 30);
    t();
    assert.strictEqual(calls, 1, '首次应立即执行（前沿）');
    await sleep(50);
    assert.strictEqual(calls, 1, '无后续调用时不应有尾随');
  }

  // 5) throttle：连续调用 = 前沿一次 + 尾随补一次，尾随用最后一次参数
  {
    let calls = 0;
    let lastArg = null;
    const t = throttle((x) => { calls++; lastArg = x; }, 30);
    t(1);                       // 前沿立即执行
    assert.strictEqual(calls, 1);
    t(2); t(3);                 // wait 内，排尾随
    await sleep(60);
    assert.strictEqual(calls, 2, '前沿 + 尾随 = 2 次');
    assert.strictEqual(lastArg, 3, '尾随用最后一次参数');
  }

  // 6) throttle.cancel：清除尾随
  {
    let calls = 0;
    const t = throttle(() => { calls++; }, 30);
    t(1);                       // 前沿
    t(2);                       // 排尾随
    t.cancel();
    await sleep(60);
    assert.strictEqual(calls, 1, 'cancel 后不应有尾随');
  }

  // 7) this 绑定：debounce 应保留调用时的 this
  {
    const ctx = { val: 42 };
    let captured = null;
    const d = debounce(function () { captured = this.val; }, 20);
    d.call(ctx);
    await sleep(40);
    assert.strictEqual(captured, 42, 'debounce 应保留 this');
  }

  console.log('throttle-debounce ok');
})().catch(e => { console.error(e); process.exit(1); });
