'use strict';
// 单元 #3 锁：detail _loadSiblings 已迁 C.getAll，不再被平台 .get() 20 条上限截断
const assert = require('assert');
const fs = require('fs');
const path = require('path');

const src = fs.readFileSync(
  path.join(__dirname, '../..', 'miniprogram', 'pages', 'detail', 'detail.js'),
  'utf8'
);

// _loadSiblings 不应再出现 .limit(...).get() 这种被截断的写法。
// 排查范围：函数体大约在「async _loadSiblings」到下一个顶层方法之间。
const loadSib = src.match(/async\s+_loadSiblings\s*\([^)]*\)\s*\{[\s\S]*?\n  \},/);
assert.ok(loadSib, '_loadSiblings 函数体可定位');
const body = loadSib[0];

assert.ok(!/\.limit\(\s*\d+\s*\)\s*\.get\(\)/.test(body),
  '_loadSiblings 不应再用 .limit(N).get()，会被小程序端 20 条上限截断');
assert.ok(/C\.getAll\(/.test(body), '_loadSiblings 必须走 C.getAll 分页拉全');
assert.ok(/field\(\{\s*_id:\s*true\s*\}\)/.test(body),
  '只取 _id 字段，单页 payload 极小');

console.log('detail siblings getAll ok');
