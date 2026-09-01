// tests/wrong-windowing.test.js · A2 守卫：wrong.js 应使用 windowing 而不是把 filtered 全量塞 list
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const src = fs.readFileSync(path.join(__dirname, '../../miniprogram/pages/wrong/wrong.js'), 'utf8');

assert.ok(/windowSize\s*:\s*\d+/.test(src), '必须声明 windowSize');
assert.ok(/loadMore\s*\(/.test(src), '必须有 loadMore 方法');
assert.ok(/onReachBottom\s*\(/.test(src), '必须接 onReachBottom');
assert.ok(/_filtered/.test(src), '应保存 _filtered 全集到实例（不走 setData）');
// applyFilter 末尾不能再 setData({ list: <过滤后全集变量> }) —— 必须 slice
// 简化校验：applyFilter 函数体里要出现 slice(0, win) 或 slice(0, this.data.windowSize) 风格
assert.ok(/slice\(0,\s*win\)|slice\(0,\s*this\.data\.windowSize\)/.test(src),
  'applyFilter 应 slice 到 window');

const wxml = fs.readFileSync(path.join(__dirname, '../../miniprogram/pages/wrong/wrong.wxml'), 'utf8');
assert.ok(/hasMore/.test(wxml), 'wxml 应有 hasMore 提示');

console.log('wrong windowing ok');
