// audit-67 PR-T: onboarding 流程关键节点验证
// 页面：miniprogram/pages/onboarding/onboarding.js
//
// 守住四条：
//   1. 必须有 3 张 slides（少了首屏教学缺失，多了用户疲劳——产品基线）
//   2. swipe(e) 必须根据 e.detail.current 真同步 data.current
//      （历史上曾犯：监听 bindchange 但不 setData，下方 dots 不亮）
//   3. next() 在最后一张时必须调 finish() 进入 home，否则永远走不完
//   4. finish() 必须 setStorageSync('onboardingDone', ...) + reLaunch 到 home
//      （少了 onboardingDone，下次启动 splash 还会把用户拉回 onboarding，死循环）
const assert = require('assert');
const path = require('path');

let pageDef;
const calls = { setStorage: [], reLaunch: [] };

global.Page = def => { pageDef = def; };
global.getApp = () => ({ globalData: {} });
global.wx = {
  setStorageSync(k, v) { calls.setStorage.push([k, v]); },
  getStorageSync: () => null,
  reLaunch(opt) { calls.reLaunch.push(opt && opt.url); }
};

const modPath = path.resolve(__dirname, '../miniprogram/pages/onboarding/onboarding.js');
delete require.cache[modPath];
require(modPath);

assert.ok(pageDef, 'onboarding page should register via Page()');
assert.ok(Array.isArray(pageDef.data.slides),
  'onboarding.data.slides 必须是数组');
assert.strictEqual(pageDef.data.slides.length, 3,
  'onboarding 应有 3 张教学卡（产品基线，少了/多了都需要重新评审）');

// 每张 slide 必须有 title + sub（用户能看到的文案），不能漏字段
pageDef.data.slides.forEach((s, i) => {
  assert.ok(s.title && s.sub,
    'slides[' + i + '] 缺 title 或 sub（用户首屏教学会变空白）');
});

function makePage(extra) {
  const setDataLog = [];
  const p = {
    ...pageDef,
    data: JSON.parse(JSON.stringify(pageDef.data || {})),
    setData(patch, cb) {
      setDataLog.push(patch);
      Object.assign(this.data, patch);
      if (cb) cb();
    },
    _setDataLog: setDataLog
  };
  Object.assign(p.data, extra || {});
  return p;
}

// ── 流程 1: swipe 同步 current ────────────────────────────────────
{
  const page = makePage();
  page.swipe({ detail: { current: 2 } });
  assert.strictEqual(page.data.current, 2,
    'swipe 必须把 e.detail.current 真写入 data.current（否则 dots 不亮）');
}

// ── 流程 2: next 在中间页 → current+1；在最后一页 → finish() ───────
{
  const page = makePage({ current: 0 });
  page.next();
  assert.strictEqual(page.data.current, 1,
    'next 在第 0 页应推到第 1 页');

  page.next();
  assert.strictEqual(page.data.current, 2,
    'next 在第 1 页应推到第 2 页');

  // 此时已是最后一张（index=2，length-1=2）→ next 应触发 finish
  calls.setStorage.length = 0;
  calls.reLaunch.length = 0;
  page.next();
  assert.ok(calls.setStorage.some(([k]) => k === 'onboardingDone'),
    '最后一张点 next 应 setStorageSync("onboardingDone", ...)（否则下次启动死循环回 onboarding）');
  assert.ok(calls.reLaunch.some(url => /\/pages\/home\/home/.test(url || '')),
    '最后一张点 next 应 reLaunch 到 /pages/home/home');
}

// ── 流程 3: skip → 直接 finish() ──────────────────────────────────
{
  calls.setStorage.length = 0;
  calls.reLaunch.length = 0;
  const page = makePage({ current: 0 });
  page.skip();
  assert.ok(calls.setStorage.some(([k, v]) => k === 'onboardingDone' && v),
    'skip 也必须写 onboardingDone，否则跳过即失效');
  assert.ok(calls.reLaunch.length === 1 &&
    /\/pages\/home\/home/.test(calls.reLaunch[0] || ''),
    'skip 应 reLaunch home');
}

console.log('onboarding-flow ok');
