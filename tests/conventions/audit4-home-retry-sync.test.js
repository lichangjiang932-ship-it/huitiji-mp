// audit4 P2-3 + Lens 2: retrySync 防抖 — 连点不应并发多次 onShow。
// 不直接 require home.js（依赖大量 wx/小程序 API），而是抽出 retrySync 核心逻辑
// 校验 _syncing 标志位语义。同时校验源码确实带防抖代码。
const assert = require('assert');
const fs = require('fs');
const path = require('path');

// —— 源码静态校验 ——
const homeJs = fs.readFileSync(
  path.join(__dirname, '../..', 'miniprogram/pages/home/home.js'),
  'utf8'
);
assert.ok(/async\s+retrySync\s*\(\)/.test(homeJs),
  'retrySync 应改为 async');
assert.ok(/if\s*\(\s*this\._syncing\s*\)\s*return/.test(homeJs),
  'retrySync 应有 _syncing 防抖快速返回');
assert.ok(/this\._syncing\s*=\s*true/.test(homeJs),
  'retrySync 应在开始时置 _syncing=true');
assert.ok(/finally\s*\{[^}]*this\._syncing\s*=\s*false/s.test(homeJs),
  'retrySync 应在 finally 里复位 _syncing');
assert.ok(/await\s+this\.onShow\(\s*(true)?\s*\)/.test(homeJs),
  'retrySync 应 await onShow 完成（用于防抖周期）；可传 true 强制刷新（P1-7 TTL）');

// —— 行为模拟 ——
let onShowCalls = 0;
const ctx = {
  _syncing: false,
  async onShow() {
    onShowCalls += 1;
    // 模拟一次同步耗时
    await new Promise(r => setTimeout(r, 30));
  },
  async retrySync() {
    if (this._syncing) return;
    this._syncing = true;
    try {
      await this.onShow();
    } finally {
      this._syncing = false;
    }
  },
};

(async () => {
  // 连点 5 次：只应有 1 次 onShow 真正执行
  const tasks = [
    ctx.retrySync(),
    ctx.retrySync(),
    ctx.retrySync(),
    ctx.retrySync(),
    ctx.retrySync(),
  ];
  await Promise.all(tasks);
  assert.strictEqual(onShowCalls, 1, '5 次并发 retrySync 应被合并为 1 次 onShow');
  assert.strictEqual(ctx._syncing, false, '完成后 _syncing 应复位');

  // 完成后再点 — 应允许第 2 次
  await ctx.retrySync();
  assert.strictEqual(onShowCalls, 2, '前一次完成后再点应允许第 2 次同步');

  // 即便 onShow 抛错，_syncing 也应在 finally 里复位（防卡死）
  let threw = false;
  ctx.onShow = async () => { throw new Error('boom'); };
  try {
    await ctx.retrySync();
  } catch (e) {
    threw = true;
  }
  assert.strictEqual(threw, true, 'onShow 抛错应外抛');
  assert.strictEqual(ctx._syncing, false, '错误路径也必须复位 _syncing');

  console.log('audit4 home retrySync debounce ok');
})().catch(e => {
  console.error(e);
  process.exit(1);
});
