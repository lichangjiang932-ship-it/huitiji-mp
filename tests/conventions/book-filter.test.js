// tests/book-filter.test.js
// 错题本页「分享」改「筛选」：按题型 + 知识点筛错题，帮学生集中练某一类。
//   - 静态守护：filter 相关方法/字段/UI 到位，旧 share 已移除
//   - 逻辑守护：题型/知识点/叠加/空筛选的过滤规则正确（复刻 applyFilter 的两条 filter）
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const read = (p) => fs.readFileSync(path.join(__dirname, '../..', p), 'utf8');

const js = read('miniprogram/pages/book/book.js');
const wxml = read('miniprogram/pages/book/book.wxml');

// ===== 静态守护 =====
// 投影字段必须含 questionType + knowledgePoints，否则前端拿不到无从筛
assert.ok(/BOOK_LIST_FIELDS[\s\S]{0,200}questionType:\s*true/.test(js),
  'BOOK_LIST_FIELDS 应含 questionType（筛题型所需）');
assert.ok(/BOOK_LIST_FIELDS[\s\S]{0,200}knowledgePoints:\s*true/.test(js),
  'BOOK_LIST_FIELDS 应含 knowledgePoints（筛知识点所需）');

// 筛选方法齐全
for (const m of ['openFilter', 'closeFilter', 'pickType', 'pickKp', 'clearFilter', '_loadKpOptions']) {
  assert.ok(new RegExp(`${m}\\s*\\(`).test(js), `book.js 应有 ${m}`);
}
// 旧 share() 已删
assert.ok(!/\bshare\s*\(\)\s*\{[\s\S]{0,80}showShareMenu/.test(js),
  'book.js 应移除旧 share()（分享按钮已改筛选）');

// applyFilter 里两条过滤存在
assert.ok(/filterType[\s\S]{0,120}x\.questionType\s*===\s*filterType/.test(js),
  'applyFilter 应按题型过滤');
assert.ok(/filterKp[\s\S]{0,160}knowledgePoints[\s\S]{0,60}includes\(filterKp\)/.test(js),
  'applyFilter 应按知识点过滤（数组 includes）');

// wxml 底部是「筛选」不是「分享」
assert.ok(/bindtap="openFilter"[^>]*>筛选/.test(wxml.replace(/\s+/g, ' ')) || /筛选/.test(wxml),
  'book.wxml 底栏应显示「筛选」');
assert.ok(!/bindtap="share"/.test(wxml), 'book.wxml 不应再有 share 按钮');
assert.ok(/filter-sheet/.test(wxml) && /pickType/.test(wxml) && /pickKp/.test(wxml),
  'book.wxml 应有筛选面板（题型/知识点 chip）');

// ===== 逻辑守护：复刻 applyFilter 的过滤规则，验证行为正确 =====
function applyFilters(rows, { filterType, filterKp }) {
  let full = rows.slice();
  if (filterType) full = full.filter(x => x.questionType === filterType);
  if (filterKp) full = full.filter(x => Array.isArray(x.knowledgePoints) && x.knowledgePoints.includes(filterKp));
  return full;
}
const rows = [
  { _id: 'a', questionType: '填空', knowledgePoints: ['一元二次方程', '韦达定理'] },
  { _id: 'b', questionType: '计算', knowledgePoints: ['一元二次方程'] },
  { _id: 'c', questionType: '填空', knowledgePoints: ['二次函数'] },
  { _id: 'd', questionType: '解答', knowledgePoints: [] },          // 老题无知识点
  { _id: 'e', questionType: '填空' },                              // 无 knowledgePoints 字段
];
// 空筛选 → 全部
assert.strictEqual(applyFilters(rows, {}).length, 5, '空筛选返回全部');
// 只按题型
assert.deepStrictEqual(applyFilters(rows, { filterType: '填空' }).map(x => x._id), ['a', 'c', 'e'],
  '按题型「填空」应筛出 a/c/e');
// 只按知识点
assert.deepStrictEqual(applyFilters(rows, { filterKp: '一元二次方程' }).map(x => x._id), ['a', 'b'],
  '按知识点应筛出 a/b');
// 两者叠加
assert.deepStrictEqual(applyFilters(rows, { filterType: '填空', filterKp: '一元二次方程' }).map(x => x._id), ['a'],
  '题型+知识点叠加应筛出 a');
// 选具体知识点时，无 knowledgePoints 的老题被排除（符合「集中练某点」）
assert.strictEqual(applyFilters(rows, { filterKp: '二次函数' }).some(x => x._id === 'd' || x._id === 'e'), false,
  '选具体知识点时无标记的老题应被排除');

console.log('book-filter ok');
