const assert = require('assert');
const fs = require('fs');
const path = require('path');

const wxml = fs.readFileSync(
  path.join(__dirname, '../..', 'miniprogram/pages/preview/preview.wxml'),
  'utf8'
);
const wxss = fs.readFileSync(
  path.join(__dirname, '../..', 'miniprogram/pages/preview/preview.wxss'),
  'utf8'
);
const js = fs.readFileSync(
  path.join(__dirname, '../..', 'miniprogram/pages/preview/preview.js'),
  'utf8'
);
const rectHelper = fs.readFileSync(
  path.join(__dirname, '../..', 'miniprogram/pages/preview/helpers/rect.js'),
  'utf8'
);
const flowHelper = fs.readFileSync(
  path.join(__dirname, '../..', 'miniprogram/pages/preview/helpers/flow.js'),
  'utf8'
);
const printRender = fs.readFileSync(
  path.join(__dirname, '../..', 'miniprogram/pages/preview/helpers/print-render.js'),
  'utf8'
);

// 1. select 模式 topbar 不应再有「去手迹/打印版」入口
const topbar = wxml.slice(
  wxml.indexOf('<view class="topbar">'),
  wxml.indexOf('<view class="canvas-stage')
);
assert.ok(!topbar.includes('去手迹'), 'select topbar should not show 去手迹');
assert.ok(!topbar.includes('setPrintOn'), 'select topbar should not bind the erase/print toggle');
assert.ok(!topbar.includes('mini-seg'), 'select topbar should not keep the old two-option segment');

// 2. 整个 wxml 不应再有 seg-wrap「打印版/原图」（sheet-tab 里的「打印版」是另一个功能，允许保留）
assert.ok(!wxml.includes('seg-wrap'), 'editor/annotate 模式的 seg-wrap 已下线，wxml 不应再出现');
assert.ok(!wxml.includes('setPrintOn'), 'wxml 不应再绑定 setPrintOn');
assert.ok(!wxml.includes('setPrintOff'), 'wxml 不应再绑定 setPrintOff');
assert.ok(!wxml.includes('togglePrint'), 'wxml 不应再绑定 togglePrint');

// 3. wxss 中无残留样式
assert.ok(!/\.mini-seg\b/.test(wxss), 'unused mini-seg styles should be removed');
assert.ok(!/\.seg-wrap\b/.test(wxss), 'unused seg-wrap styles should be removed');
assert.ok(!/\.seg-item\b/.test(wxss), 'unused seg-item styles should be removed');

// 4. preview.js 不再有任何 printMode 死代码
assert.ok(!js.includes("title: '去手迹中...'"), 'loading text should not show 去手迹');
assert.ok(!/\bprintMode\b/.test(js), 'preview.js 不应再出现 printMode 字段');
assert.ok(!/\bprintSrc\b/.test(js), 'preview.js 不应再出现 printSrc 字段');
assert.ok(!/setPrintOn|setPrintOff|togglePrint/.test(js), 'preview.js 不应再出现 print 切换方法');
assert.ok(!/buildPrintVersion/.test(js), 'preview.js 不应再调用 buildPrintVersion');

// 5. rect helper 的 snapshot/restore 不应再带 printMode/printSrc
assert.ok(!/printMode|printSrc/.test(rectHelper), 'helpers/rect.js 的 snapshot/restore 字段已删');

// 6. flow / print-render helper 不应再定义/导出 buildPrintVersion / renderPrintVersion
assert.ok(!/function\s+buildPrintVersion|\bbuildPrintVersion\s*[:=]/.test(flowHelper), 'helpers/flow.js 应已移除 buildPrintVersion');
assert.ok(!/function\s+renderPrintVersion|\brenderPrintVersion\s*[:=]/.test(printRender), 'helpers/print-render.js 应已移除 renderPrintVersion');

console.log('preview remove erase toggle ok');
