// audit-67 PR-T: splash 闪屏 1.5s 期间不应该有可交互元素
// 历史教训：曾在 splash 加按钮"立即开始" → 用户点击后跳 home，但 setTimeout
// 1.5s 后又 reLaunch 一次，造成"首屏闪烁后跳回 home"二段动画+栈混乱。
// 决策：splash 期间只展示品牌动画，不放任何交互绑定；流程跳转由 setTimeout
// 统一发起。
//
// 本测试用静态扫描实现，避免引入 wx 全局把 setTimeout/reLaunch 真跑一遍（更稳）。
const assert = require('assert');
const fs = require('fs');
const path = require('path');

function read(p) { return fs.readFileSync(path.join(__dirname, '../..', p), 'utf8'); }

const wxml = read('miniprogram/pages/splash/splash.wxml');
const js = read('miniprogram/pages/splash/splash.js');

// ── 断言 1: splash.wxml 不允许任何用户交互绑定 ─────────────────────
const INTERACTION_BINDINGS = [
  'bindtap', 'catchtap',
  'bindlongpress', 'catchlongpress',
  'bindlongtap', 'catchlongtap',
  'bindtouchstart', 'catchtouchstart',
  'bindtouchend', 'catchtouchend',
  'bindtouchmove', 'catchtouchmove',
  'bindsubmit', 'catchsubmit',
  'bindconfirm', 'catchconfirm',
  'bindinput', 'catchinput'
];
const offenders = [];
INTERACTION_BINDINGS.forEach(b => {
  const re = new RegExp('\\b' + b + '\\s*=', 'g');
  if (re.test(wxml)) offenders.push(b);
});
assert.strictEqual(offenders.length, 0,
  'splash.wxml 1.5s 闪屏期间不应有任何交互绑定（命中: ' + offenders.join(',') + '）\n' +
  '如确需"跳过"按钮，请挪到 onboarding 页，不要污染 splash 跳转栈。');

// ── 断言 2: splash 也不应该有 button / input / form 等天然可交互组件 ──
const FORBIDDEN_TAGS = ['<button', '<input', '<textarea', '<form', '<checkbox', '<radio', '<switch'];
const badTags = FORBIDDEN_TAGS.filter(t => wxml.toLowerCase().includes(t));
assert.strictEqual(badTags.length, 0,
  'splash.wxml 不应包含表单/按钮组件（命中: ' + badTags.join(',') + '）');

// ── 断言 3: splash.js 必须用 setTimeout 而非依赖用户点击触发跳转 ───
assert.ok(/setTimeout\s*\(/.test(js),
  'splash.js 必须用 setTimeout 自动跳转（不能等用户点击）');
// 至少出现一次 reLaunch（onboarding 或 home 任一）
assert.ok(/wx\.reLaunch\s*\(/.test(js),
  'splash.js 应通过 wx.reLaunch 跳转，避免页面栈累积');
// setTimeout 等待时间 1000~3000ms 区间内合理（过长是体验事故）
const m = js.match(/setTimeout\s*\([^,]+,\s*(\d+)\s*\)/);
assert.ok(m, '应能解析到 setTimeout 的 ms 参数');
const ms = parseInt(m[1], 10);
assert.ok(ms >= 1000 && ms <= 3000,
  'splash setTimeout 应在 1000~3000ms（当前 ' + ms + 'ms，1500 是基线）');

console.log('splash-no-interaction ok');
