// 回归（来自真机/模拟器控制台告警）：
//  ① 组件 wxss 不允许标签/ID/属性选择器 —— service-sheet 的 button.btn-row 改为 .btn-row
//  ② preview 触摸层是普通 <view>，touch 事件只有 clientX/Y（没有 canvas 的 x/y）。
//     旧代码 const t = e.touches[0]; ... t.x → undefined → setData(startX, undefined) 告警，
//     且框选坐标错乱。改为 _touchPoint() 用 clientX/Y 减去触摸层偏移换算成层内坐标。
const assert = require('assert');
const fs = require('fs');
const path = require('path');
function read(p) { return fs.readFileSync(path.join(__dirname, '../..', p), 'utf8'); }

// ① service-sheet 组件 wxss 无标签选择器
const ss = read('miniprogram/components/service-sheet/index.wxss').replace(/\/\*[\s\S]*?\*\//g, '');
assert.ok(!/\bbutton\s*[.:{]/.test(ss),
  'service-sheet 组件 wxss 不应含 button 标签选择器（组件 wxss 禁标签/ID/属性选择器，用 .btn-row）');

// ② preview 触摸坐标统一走 _touchPoint（clientX/Y - 触摸层偏移）
const pv = read('miniprogram/pages/preview/preview.js');
assert.ok(/_touchPoint\(e\)\s*{/.test(pv), 'preview 应有 _touchPoint() 统一取触摸坐标');
assert.ok(/_measureTouchLayer/.test(pv), 'preview 应有 _measureTouchLayer() 量触摸层偏移');
assert.ok(/\.touch-layer/.test(pv) && /boundingClientRect/.test(pv),
  '_measureTouchLayer 应量 .touch-layer 的 boundingClientRect');
assert.ok(/t\.clientX != null \? t\.clientX : t\.x/.test(pv),
  '_touchPoint 应优先用 clientX（<view> 触摸无 canvas 的 x/y）');
assert.ok(!/const t = e\.touches\[0\]/.test(pv),
  'tStart/tMove 不应再直接读 e.touches[0]（拿到无 x/y 的对象 → setData undefined）');
// tStart/tMove 调用 _touchPoint
assert.ok(/tStart\(e\)\s*{[\s\S]{0,80}_touchPoint\(e\)/.test(pv), 'tStart 应用 _touchPoint');
assert.ok(/tMove\(e\)\s*{[\s\S]{0,120}_touchPoint\(e\)/.test(pv), 'tMove 应用 _touchPoint');

console.log('preview-touch-coords + service-sheet wxss ok');
