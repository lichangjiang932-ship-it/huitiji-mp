// Batch F-β 体验/假象清理测试
const assert = require('assert');
const fs = require('fs');
const path = require('path');

function read(p) { return fs.readFileSync(path.join(__dirname, '../..', p), 'utf8'); }

// F9: scan 不再画"查看批改"假饼 (阶段3.4 统一改为“功能开发中”弹窗)
const scan = read('miniprogram/packageTool/scan/scan.js');
assert.ok(!/查看批改/.test(scan), 'scan should remove fake 查看批改 button');
assert.ok(/功能开发中/.test(scan), 'scan should show 功能开发中 unified modal');
assert.ok(!/需后端批改接口/.test(scan), 'scan should not toast 需后端批改接口');

// F12: newbook trialLeft 死值已删
const nb = read('miniprogram/packageMore/newbook/newbook.js');
const nbxml = read('miniprogram/packageMore/newbook/newbook.wxml');
assert.ok(!/trialLeft/.test(nb), 'newbook.js should remove trialLeft hardcode');
assert.ok(!/trialLeft|剩.*次体验/.test(nbxml), 'newbook.wxml should remove 剩X次体验 fake');

// F10: home unreadCount 接云端 messages.count
const home = read('miniprogram/pages/home/home.js');
assert.ok(/collection\('messages'\)\.where\(\{ read: false \}\)\.count/.test(home),
  'home should fetch unread count from cloud messages');

// F11: report 走 submitReport 云函数（限流+内容安全+fileID归属校验）+ 失败本地兜底
// 2026-09：原前端直写 reports 集合已改为统一走 submitReport 云函数，测试同步更新。
const rep = read('miniprogram/packageHelp/report/report.js');
assert.ok(/C\.call\('submitReport'/.test(rep), 'report should call submitReport cloud function');
assert.ok(/ReportQueue\.pushQueue|__reports_pending/.test(rep), 'report should fallback to local queue (via report-queue.js)');
assert.ok(!/setTimeout\(\(\) => \{\s*wx\.hideLoading\(\);\s*wx\.showToast\(\{ title: '已收到/.test(rep),
  'report should remove fake 600ms setTimeout');

console.log('F-β ux ok');
