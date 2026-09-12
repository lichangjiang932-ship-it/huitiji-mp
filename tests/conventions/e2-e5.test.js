// E2/3/4/5
const assert = require('assert');
const fs = require('fs');
const path = require('path');

// E2 VIP
const vipUi = fs.readFileSync(path.join(__dirname, '../../miniprogram/packageMore/vip/vip.js'), 'utf8');
assert.ok(/paying:\s*false/.test(vipUi), 'vip should have paying lock');
assert.ok(/if \(this\.data\.paying\) return/.test(vipUi), 'vip pay should check lock');

const vipOrder = fs.readFileSync(path.join(__dirname, '../../cloudfunctions/vipOrder/index.js'), 'utf8');
assert.ok(/30 \* 60 \* 1000/.test(vipOrder), 'vipOrder should reject stale orders');
assert.ok(/user\.vipExpireAt[\s\S]{0,80}new Date\(user\.vipExpireAt\) > now/.test(vipOrder),
  'vipOrder should stack on existing expire');

// E3 print
const print = fs.readFileSync(path.join(__dirname, '../../miniprogram/packageTool/print/print.js'), 'utf8');
// 2026-09 修正：小程序端 db.get 单次上限 20 条，按 100 拆桶时每桶只回前 20 → 大于 20 题
// 的试卷静默缺题。必须按 20 拆（原约定测试把 100 桶这个 bug 钉死了，一并纠正）。
assert.ok(/i \+= 20/.test(print) && !/i \+= 100/.test(print), 'print should chunk wrongIds by 20 (client get limit)');
assert.ok(/ids\.map\(id => map\.get\(id\)\)\.filter\(Boolean\)/.test(print),
  'print should preserve wrongIds order');

// E4 erase persistence
const del = fs.readFileSync(path.join(__dirname, '../../cloudfunctions/delWrong/index.js'), 'utf8');
assert.ok(/erasedFileID:\s*true/.test(del), 'delWrong should also collect erased files');

const da = fs.readFileSync(path.join(__dirname, '../../cloudfunctions/deleteAccount/index.js'), 'utf8');
assert.ok(/erasedFileID:\s*true/.test(da), 'deleteAccount should also collect erased files');

const det = fs.readFileSync(path.join(__dirname, '../../miniprogram/pages/detail/detail.js'), 'utf8');
assert.ok(/erasedLocal\s*\|\|\s*originalLocal/.test(det) || /item\.erasedFileID \|\| item\.imageFileID/.test(det),
  'detail should prefer erasedFileID');

// E5 messages + listMine
const msg = fs.readFileSync(path.join(__dirname, '../../miniprogram/packageMore/messages/messages.js'), 'utf8');
assert.ok(/cloudOk/.test(msg), 'messages should distinguish empty vs error');

const lm = fs.readFileSync(path.join(__dirname, '../../cloudfunctions/listMine/index.js'), 'utf8');
assert.ok(/\.aggregate\(\)/.test(lm), 'listMine should use aggregate');
// 2026-07: aggregate 兜底不再循环拉 5 万条到内存聚合（几十 MB + 50 次串行 RPC，稳定超时），
// 改成两次 count() 走索引计数，语义等价。
assert.ok(!/skip < 50000/.test(lm), 'listMine must not page 50k docs into memory');
assert.ok(/lastPracticeAt: _\.exists\(true\)/.test(lm) && /\.count\(\)/.test(lm),
  'listMine accuracy fallback should use indexed count() instead of in-memory aggregation');

console.log('E2-E5 ok');
