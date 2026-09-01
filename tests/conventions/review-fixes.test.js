// Regression coverage for the May 30 review fixes.
const assert = require('assert');
const fs = require('fs');
const path = require('path');

function read(p) {
  return fs.readFileSync(path.join(__dirname, '../..', p), 'utf8');
}

const detail = read('miniprogram/pages/detail/detail.js');
assert.ok(/'item\.mastery':\s*review\.mastery/.test(detail),
  'detail practice should update item.mastery for the visible progress bar');
assert.ok(/'item\.nextReviewAt':\s*review\.nextReviewAt/.test(detail),
  'detail practice should update item.nextReviewAt for repeat practice in the same page');
assert.ok(/'item\.practiced':\s*review\.practiced/.test(detail),
  'detail practice should update item.practiced so the next tap uses fresh state');

const wrong = read('miniprogram/pages/wrong/wrong.js');
assert.ok(/this\._loadKpOptions\(\)/.test(wrong),
  'wrong page should load knowledge point options before the filter sheet is shown');
assert.ok(/knowledgePoint/.test(wrong) && /knowledgePoints/.test(wrong) && /\.includes\(knowledgePoint\)/.test(wrong),
  'wrong page should actually filter list items by selected knowledgePoint');
assert.ok(/全部知识点/.test(wrong) && /knowledgePoint:\s*''/.test(wrong),
  'wrong page should treat the all-knowledge option as clearing the filter');

const migrate = read('cloudfunctions/migrateGrade/index.js');
assert.ok(/process\.env\.ADMIN_OPENIDS/.test(migrate),
  'migrateGrade should read ADMIN_OPENIDS from cloud function environment variables');

const streak = read('miniprogram/utils/streak.js');
assert.ok(/function localDateKey/.test(streak),
  'streak should use a local date helper instead of UTC date slicing');
assert.ok(!/new Date\(\)\.toISOString\(\)\.slice\(0,\s*10\)/.test(streak),
  'streak today should not use UTC toISOString date');

const search = read('cloudfunctions/searchWrongs/index.js');
// 2026-07 性能：正则 OR 走不了索引，每多一个字段就多扫一遍候选集。
// 收敛到真正承载关键词的三个字段；subject 有独立筛选器，tags/aiHint 命中率低且与 ocrText 重合。
assert.ok(/title:\s*re/.test(search) && /ocrText:\s*re/.test(search) && /knowledgePoints:\s*re/.test(search),
  'searchWrongs should search title, OCR text and knowledge points');
assert.ok(!/tags:\s*re/.test(search) && !/subject:\s*re/.test(search),
  'searchWrongs should not regex-scan low-yield fields (perf: unindexed OR)');

console.log('review fixes regression ok');
