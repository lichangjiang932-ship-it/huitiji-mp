// 回归：book 详情页列表只投影展示所需字段（标题/学科/日期），不拉 AI 大字段。
// 录入错题后会 redirectTo 进本页，若拉全字段(aiAnswer/aiExplain/aiSteps/aiPlan/ocrText…)
// 整列 setData 过桥负载暴增 → "最后一下"明显卡顿。
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const src = fs.readFileSync(path.join(__dirname, '../..', 'miniprogram/pages/book/book.js'), 'utf8');

assert.ok(/BOOK_LIST_FIELDS\s*=\s*\{/.test(src), 'book.js 应定义 BOOK_LIST_FIELDS 字段投影');
assert.ok(/getAll\([\s\S]*?\.field\(BOOK_LIST_FIELDS\)/.test(src),
  'book.js getAll 应 .field(BOOK_LIST_FIELDS) 限制返回字段');

const m = src.match(/BOOK_LIST_FIELDS\s*=\s*\{([\s\S]*?)\}/);
assert.ok(m, '应能取到 BOOK_LIST_FIELDS 定义');
['aiAnswer', 'aiExplain', 'aiSteps', 'aiPlan', 'ocrText', 'knowledge'].forEach(f => {
  assert.ok(!new RegExp('\\b' + f + '\\b').test(m[1]),
    `BOOK_LIST_FIELDS 不应包含大字段 ${f}（会让 setData 卡顿）`);
});
// 渲染必需的小字段在
['title', 'subject', 'createdAt'].forEach(f => {
  assert.ok(new RegExp('\\b' + f + '\\b').test(m[1]), `BOOK_LIST_FIELDS 应含展示字段 ${f}`);
});

console.log('book-list-projection ok');
