const assert = require('assert');
const fs = require('fs');
const path = require('path');
const read = (p) => fs.readFileSync(path.join(__dirname, '../..', p), 'utf8');

const shootWxml = read('miniprogram/pages/shoot/shoot.wxml');
const shootJs = read('miniprogram/pages/shoot/shoot.js');
const shootWxss = read('miniprogram/pages/shoot/shoot.wxss');
const projectConfig = JSON.parse(read('project.config.json'));

assert.ok(!/class="tip"|privacy-tip|为了保证图片质量|请勿上传|请正对文档拍摄/.test(shootWxml),
  'shoot page should not render camera overlay tips');
assert.ok(!/\btip\b|为了保证图片质量|连续拍摄多页/.test(shootJs),
  'shoot page should not maintain tip text state');
assert.ok(!/\.tip\b|\.privacy-tip\b/.test(shootWxss),
  'shoot page should not keep unused tip styles');

// 2026-09：packageTool/erase 页面已作为死代码删除（app.json 无该页、全仓零导航入口，
// feature-flags.erase 亦标记废弃），原先针对 erase 页的 tip 断言随之移除。
assert.ok(!fs.existsSync(path.join(__dirname, '../../miniprogram/packageTool/erase')),
  'packageTool/erase 应保持删除状态（死页面，零导航入口）');

assert.strictEqual(projectConfig.setting && projectConfig.setting.preloadBackgroundData, false,
  'project config should not enable background fetch preloading');

console.log('camera tips removed ok');
