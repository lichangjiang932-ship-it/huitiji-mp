// detail 原图/擦除切换按钮
const assert = require('assert');
const fs = require('fs');
const path = require('path');

const js = fs.readFileSync(path.join(__dirname, '../../miniprogram/pages/detail/detail.js'), 'utf8');
assert.ok(/toggleImgMode/.test(js), 'detail.js should declare toggleImgMode');
assert.ok(/imgMode:\s*hasErased\s*\?\s*'erased'\s*:\s*'original'/.test(js),
  'detail.js should init imgMode based on hasErased');

const xml = fs.readFileSync(path.join(__dirname, '../../miniprogram/pages/detail/detail.wxml'), 'utf8');
assert.ok(/bindtap="toggleImgMode"/.test(xml), 'detail.wxml should bind toggleImgMode');
assert.ok(/erasedLocal/.test(xml), 'detail.wxml should gate toggle by erasedLocal');

console.log('detail img toggle ok');
