const assert = require('assert');
const fs = require('fs');
const path = require('path');

const wxml = fs.readFileSync(
  path.join(__dirname, '..', 'miniprogram/pages/preview/preview.wxml'),
  'utf8'
);
const wxss = fs.readFileSync(
  path.join(__dirname, '..', 'miniprogram/pages/preview/preview.wxss'),
  'utf8'
);
const js = fs.readFileSync(
  path.join(__dirname, '..', 'miniprogram/pages/preview/preview.js'),
  'utf8'
);

const topbar = wxml.slice(
  wxml.indexOf('<view class="topbar">'),
  wxml.indexOf('<view wx:if="{{mode === \'editor\' || mode === \'annotate\'}}" class="seg-wrap">')
);

assert.ok(!topbar.includes('去手迹'), 'select topbar should not show 去手迹');
assert.ok(!topbar.includes('setPrintOn'), 'select topbar should not bind the erase/print toggle');
assert.ok(!topbar.includes('mini-seg'), 'select topbar should not keep the old two-option segment');
assert.ok(!/\.mini-seg\b/.test(wxss), 'unused mini-seg styles should be removed');
assert.ok(!js.includes("title: '去手迹中...'"), 'loading text should not show 去手迹');

console.log('preview remove erase toggle ok');
