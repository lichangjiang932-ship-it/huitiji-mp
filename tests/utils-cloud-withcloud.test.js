// cloud.js 三态契约 + withCloud 行为测试（audit-fix #1）
//
// 核心不变量：withCloud **绝不向调用方抛错**。
// 页面普遍在 await 之前就 setData({loading:true})，一旦抛错逃逸就会卡在 loading
// （2026-06-11 真实回归：analysis 的 _fetching 锁永久不释放）。
const assert = require('assert');
const path = require('path');

const MOD = path.resolve(__dirname, '../miniprogram/utils/cloud.js');

// cloud.js 顶层 getApp()，需要在 require 前装好
function load({ cloudReady = true, privacyAgreed = true, openid = 'o1' } = {}) {
  const globalData = { cloudReady, privacyAgreed, openid };
  global.getApp = () => ({ globalData });
  global.wx = {
    getAccountInfoSync: () => ({ miniProgram: { envVersion: 'develop' } }),
    getStorageSync: () => '', setStorageSync: () => {},
    cloud: { database: () => ({}) }
  };
  delete require.cache[MOD];
  // error.js 会被一同加载，确保它拿得到 wx
  const C = require(MOD);
  return { C, globalData };
}

(async () => {
  // 1) 云就绪 → 'ready'，withCloud 跑 fn 并返回其结果
  {
    const { C } = load({ cloudReady: true });
    assert.strictEqual(await C.readyState(), C.CLOUD_READY);
    const r = await C.withCloud(async () => 'from-cloud', () => 'from-local');
    assert.strictEqual(r, 'from-cloud', '云可用时应返回云结果');
  }

  // 2) 隐私未同意 → 'privacy-denied'，直接走本地降级，且 fn 不被调用
  {
    const { C } = load({ privacyAgreed: false });
    assert.strictEqual(await C.readyState(), C.CLOUD_PRIVACY_DENIED);
    let called = false;
    const r = await C.withCloud(
      async () => { called = true; return 'cloud'; },
      (reason) => 'local:' + reason
    );
    assert.strictEqual(called, false, '隐私未同意不应发起云调用');
    assert.strictEqual(r, 'local:privacy-denied', '应把原因透传给降级分支');
  }

  // 3) fn 自身抛错 → 走降级并带上 'error'，**不得抛给调用方**
  {
    const { C } = load({ cloudReady: true });
    const r = await C.withCloud(
      async () => { throw new Error('db exploded'); },
      (reason, err) => 'local:' + reason + ':' + err.message
    );
    assert.strictEqual(r, 'local:error:db exploded', 'fn 抛错应被 withCloud 接住');
  }

  // 4) 没有 localFallback 时也不抛，返回 undefined（调用方 finally 仍会跑）
  {
    const { C } = load({ cloudReady: true });
    let finallyRan = false;
    let threw = false;
    try {
      await C.withCloud(async () => { throw new Error('boom'); });
    } catch (e) { threw = true; } finally { finallyRan = true; }
    assert.strictEqual(threw, false, '无降级分支时 withCloud 也绝不能抛');
    assert.strictEqual(finallyRan, true);
  }

  // 5) 隐私未同意时 readyState 不抛（对比 ready() 会 reject privacy_required）
  {
    const { C } = load({ privacyAgreed: false });
    await assert.rejects(() => C.ready(), 'ready() 隐私未同意仍应 reject（既有契约不变）');
    assert.strictEqual(await C.readyState(), C.CLOUD_PRIVACY_DENIED, 'readyState 不应抛');
  }

  // 6) 三态常量互不相同且语义稳定
  {
    const { C } = load();
    assert.deepStrictEqual(
      [C.CLOUD_READY, C.CLOUD_OFFLINE, C.CLOUD_PRIVACY_DENIED],
      ['ready', 'offline', 'privacy-denied']
    );
  }

  // 7) 云未就绪（超时）→ 'offline' 并走本地降级。
  //    ready() 内部 30×100ms 轮询，这里把 setInterval 换成立即触发以免真等 3 秒。
  {
    const realSetInterval = global.setInterval;
    const realClearInterval = global.clearInterval;
    // 让轮询立刻推进：每次注册就同步跑满 31 次，触发超时分支
    global.setInterval = (fn) => {
      for (let i = 0; i < 31; i++) fn();
      return 1;
    };
    global.clearInterval = () => {};
    try {
      const { C } = load({ cloudReady: false });
      assert.strictEqual(await C.readyState(), C.CLOUD_OFFLINE, '云未就绪超时应为 offline');
      const r = await C.withCloud(async () => 'cloud', (reason) => 'local:' + reason);
      assert.strictEqual(r, 'local:offline', '离线应走本地降级');
    } finally {
      global.setInterval = realSetInterval;
      global.clearInterval = realClearInterval;
    }
  }

  console.log('utils cloud withCloud behavior ok');
})().catch(e => { console.error(e); process.exit(1); });
