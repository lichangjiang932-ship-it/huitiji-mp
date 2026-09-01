const assert = require('assert');
const fs = require('fs');
const path = require('path');
const read = (p) => fs.readFileSync(path.join(__dirname, '../..', p), 'utf8');

const shootWxml = read('miniprogram/pages/shoot/shoot.wxml');
const shootJs = read('miniprogram/pages/shoot/shoot.js');
const shootWxss = read('miniprogram/pages/shoot/shoot.wxss');
const eraseWxml = read('miniprogram/packageTool/erase/erase.wxml');
const eraseJs = read('miniprogram/packageTool/erase/erase.js');
const eraseWxss = read('miniprogram/packageTool/erase/erase.wxss');
const projectConfig = JSON.parse(read('project.config.json'));

assert.ok(!/class="tip"|privacy-tip|为了保证图片质量|请勿上传|请正对文档拍摄/.test(shootWxml),
  'shoot page should not render camera overlay tips');
assert.ok(!/\btip\b|为了保证图片质量|连续拍摄多页/.test(shootJs),
  'shoot page should not maintain tip text state');
assert.ok(!/\.tip\b|\.privacy-tip\b/.test(shootWxss),
  'shoot page should not keep unused tip styles');

assert.ok(!/class="tip"|提示语|请正对试卷拍摄/.test(eraseWxml),
  'erase camera page should not render tip text');
assert.ok(!/\btip\b|请正对试卷拍摄/.test(eraseJs),
  'erase page should not maintain tip text state');
assert.ok(!/\.tip\b/.test(eraseWxss),
  'erase page should not keep unused tip styles');

assert.strictEqual(projectConfig.setting && projectConfig.setting.preloadBackgroundData, false,
  'project config should not enable background fetch preloading');

console.log('camera tips removed ok');
