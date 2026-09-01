// Batch G 第四轮 4-lens 修复测试 + perf + 迁移工具
const assert = require('assert');
const fs = require('fs');
const path = require('path');

function read(p) { return fs.readFileSync(path.join(__dirname, '../..', p), 'utf8'); }
function exists(p) { return fs.existsSync(path.join(__dirname, '../..', p)); }

// G1: wxml 图标按钮加 aria-label
const back = read('miniprogram/packageMore/messages/messages.wxml');
assert.ok(/<view class="back"[^>]*aria-label="返回"/.test(back),
  'back button should have aria-label');

// G2: home 红点 + sr-only 文本 + msg-btn 入口
const homeXml = read('miniprogram/pages/home/home.wxml');
assert.ok(/msg-badge/.test(homeXml) && /sr-only/.test(homeXml),
  'home should have msg-badge with sr-only text');
const homeJs = read('miniprogram/pages/home/home.js');
assert.ok(/goMessages/.test(homeJs), 'home should have goMessages handler');

// G5: app.js 启动后离线举报队列自动重传
const appJs = read('miniprogram/app.js');
assert.ok(/flushPendingReports/.test(appJs) && /ReportQueue|__reports_pending/.test(appJs),
  'app.js should flush pending reports on launch (via ReportQueue)');

// G6: vip.js 合规——已接入真·虚拟支付（wx.requestVirtualPayment），
// 仍需保留「展示价 === 下单价（goodsPrice）=== 后台道具价」合规说明注释
const vip = read('miniprogram/packageMore/vip/vip.js');
assert.ok(/wx\.requestVirtualPayment/.test(vip) && /合规/.test(vip),
  'vip.js should use wx.requestVirtualPayment and keep price-consistency compliance note');

// G9: cloudfunctions/README.md
assert.ok(exists('cloudfunctions/README.md'), 'cloudfunctions README missing');
const cfReadme = read('cloudfunctions/README.md');
assert.ok(/updateWrongMany/.test(cfReadme) && /migrateGrade/.test(cfReadme),
  'cloudfunctions README should document new functions');

// 性能 profiling
assert.ok(exists('miniprogram/utils/perf.js'), 'utils/perf.js missing');
const perf = read('miniprogram/utils/perf.js');
assert.ok(/wx\.cloud\.callFunction = function/.test(perf), 'perf should wrap cloud.callFunction');
assert.ok(/install/.test(appJs) && /perf/.test(appJs),
  'app.js should install perf');
const settings = read('miniprogram/packageMore/settings/settings.js');
assert.ok(/showPerf/.test(settings), 'settings should expose perf report');

// 迁移脚本
assert.ok(exists('cloudfunctions/migrateGrade/index.js'), 'migrateGrade cloudfn missing');
const mg = read('cloudfunctions/migrateGrade/index.js');
assert.ok(/ADMIN_OPENIDS/.test(mg), 'migrateGrade should require admin whitelist');
assert.ok(/op === 'run'/.test(mg) || /op: 'run'/.test(mg) || /'run'/.test(mg), 'migrateGrade should support dry/run');
assert.ok(/七年级/.test(mg), 'migrateGrade should handle 初一→七年级');

// E2E 清单
assert.ok(exists('tests/E2E_CHECKLIST.md'), 'E2E checklist missing');

console.log('G + perf + migration ok');
