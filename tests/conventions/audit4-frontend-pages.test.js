// audit4 P0-1 / P1-1 / P1-2 前端页面回归
// 这些断言扫源码而非跑微信运行时——目的是把"曾经犯过的错误形态"钉死，
// 后人重构时一旦把伪 paperId / selectMode 守门 / 剪贴板封顶改回去就直接挂。
const assert = require('assert');
const fs = require('fs');
const path = require('path');

function read(p) { return fs.readFileSync(path.join(__dirname, '../..', p), 'utf8'); }

// ───────────────────────────────────────────────────────────
// P0-1: wrong.js onPsConfirm catch 不能再造伪 paperId 推进 print 页
// ───────────────────────────────────────────────────────────
const wrongJs = read('miniprogram/pages/wrong/wrong.js');

// 1. catch 块里禁止再出现 `paperId = 'p' + Date.now()` 或类似伪 id 生成
const catchSegment = (wrongJs.match(/catch\s*\(err\)\s*\{([\s\S]*?)\n\s{4}\}/) || [])[1] || '';
assert.ok(catchSegment, 'should locate catch(err) segment in onPsConfirm');
assert.ok(!/paperId\s*=\s*['"`]p['"`]\s*\+\s*Date\.now/.test(catchSegment),
  'audit4 P0-1: catch 不应再生成 "p"+Date.now() 伪 paperId');
assert.ok(!/wx\.setStorageSync\(['"`]paperList['"`]/.test(catchSegment),
  'audit4 P0-1: catch 不应再把伪 paper 塞 paperList');
assert.ok(/wx\.showToast/.test(catchSegment) && /return\s*;/.test(catchSegment),
  'audit4 P0-1: catch 应 toast + return 兜底');

// ───────────────────────────────────────────────────────────
// P1-1: smartCompose 必须在 selectMode + selectedCount>0 时先弹确认
// ───────────────────────────────────────────────────────────
assert.ok(/smartCompose\s*\(\)\s*\{[\s\S]{0,400}this\.data\.selectMode[\s\S]{0,200}this\.data\.selectedCount[\s\S]{0,400}wx\.showModal/.test(wrongJs),
  'audit4 P1-1: smartCompose 应在 selectMode+selectedCount>0 时弹 modal 确认');
assert.ok(/_doSmartCompose\s*\(\)\s*\{/.test(wrongJs),
  'audit4 P1-1: 应抽出 _doSmartCompose 内部实现');

// ───────────────────────────────────────────────────────────
// P1-2: settings.exportWrongs 剪贴板必须封顶（500 道）
// ───────────────────────────────────────────────────────────
const settingsJs = read('miniprogram/packageMore/settings/settings.js');
assert.ok(/CLIP_CAP\s*=\s*500/.test(settingsJs),
  'audit4 P1-2: exportWrongs 应声明 CLIP_CAP=500');
assert.ok(/copyList\s*=\s*truncated\s*\?\s*wrongs\.slice\(0,\s*CLIP_CAP\)\s*:\s*wrongs/.test(settingsJs),
  'audit4 P1-2: 应基于 truncated 选 copyList');
assert.ok(/buildText\(copyList\)/.test(settingsJs),
  'audit4 P1-2: setClipboardData 必须传 copyList 而不是 wrongs');
assert.ok(/truncated\s*\n?\s*\?\s*`共有\s*\$\{wrongs\.length\}/.test(settingsJs),
  'audit4 P1-2: 截断时 modal 文案应如实告知"共 N 道，仅复制前 CAP 道"');

console.log('audit4-frontend-pages ok');
