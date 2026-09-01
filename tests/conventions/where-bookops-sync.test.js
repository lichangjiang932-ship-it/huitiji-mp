// 校验 whereClause / bookOps 三元 key / delWrong sync
const assert = require('assert');
const fs = require('fs');
const path = require('path');

const ug = fs.readFileSync(path.join(__dirname, '../../miniprogram/utils/grade-state.js'), 'utf8');
assert.ok(/cmd\.or\(\[\{\s*grade:\s*key\s*\},\s*\{\s*gradeBase:\s*key/.test(ug),
  'whereClause should use OR(grade, gradeBase)');

const bo = fs.readFileSync(path.join(__dirname, '../../cloudfunctions/bookOps/index.js'), 'utf8');
assert.ok(/_openid:\s*openid,[\s\S]{0,80}name,[\s\S]{0,80}subject:\s*subject\s*\|\|\s*'',\s*[\s\S]{0,80}grade:\s*gradeMeta\.grade/.test(bo),
  'bookOps add should dedup by (name, subject, grade)');
assert.ok(/_id:\s*_\.neq\(id\)/.test(bo), 'bookOps rename should reject 3-tuple conflict');

const dw = fs.readFileSync(path.join(__dirname, '../../cloudfunctions/delWrong/index.js'), 'utf8');
// audit4 P1-4: doc(bookId).update 改成 where({_id, _openid}).update 防御纵深
// 2026-07: books.count 增减统一收口到 _shared/book-count（失败要落 error_log + 重算），
// where-guard 断言随实现搬到共享模块。
assert.ok(/bookRemovedCount/.test(dw), 'delWrong should tally removed count per book');
assert.ok(/BC\.applyDelta\(/.test(dw), 'delWrong should route book.count via shared book-count module');
const bc = fs.readFileSync(path.join(__dirname, '../../cloudfunctions/common/lib/book-count.js'), 'utf8');
assert.ok(/books'\)[\s\S]{0,60}\.where\([\s\S]{0,200}_id:\s*bookId[\s\S]{0,120}_openid:\s*openid[\s\S]{0,200}\)[\s\S]{0,60}\.update/.test(bc),
  'book-count should update books count with _openid where-guard');
assert.ok(/error_log|EL\.write/.test(bc), 'book-count must log drift for observability');

const mw = fs.readFileSync(path.join(__dirname, '../../cloudfunctions/moveWrong/index.js'), 'utf8');
// audit-67 H8: moveWrong 改用 _.inc(±n) 原子增减 book.count（替换原 count()+update 先读后写），
// 仍保留 where({_id, _openid}).update 防御纵深（万一上游权限校验被绕过，DB 层仍挡跨 owner 写）。
assert.ok(/movedFromBook/.test(mw), 'moveWrong should tally moved count per source book (movedFromBook)');
// 2026-07: 同 delWrong，_.inc 与 where-guard 收口到 _shared/book-count（见上方 bc 断言）。
assert.ok(/BC\.applyDelta\(/.test(mw), 'moveWrong should route book.count via shared book-count module');
assert.ok(/count:\s*_\.inc\(/.test(bc), 'book-count should use _.inc for atomic book.count update (H8)');
assert.ok(/openid[\s\S]{0,200}source:\s*'moveWrong:src'/.test(mw) && /source:\s*'moveWrong:dst'/.test(mw),
  'moveWrong should apply owner-scoped deltas to both source and target books');

const sw = fs.readFileSync(path.join(__dirname, '../../cloudfunctions/searchWrongs/index.js'), 'utf8');
assert.ok(/ANY_SUBJECT/.test(sw), 'searchWrongs should ignore subject=全部');
assert.ok(/_\.or\(\[\{\s*grade:\s*gradeKey\s*\},\s*\{\s*gradeBase:\s*gradeKey/.test(sw),
  'searchWrongs grade filter should use OR');

const lm = fs.readFileSync(path.join(__dirname, '../../cloudfunctions/listMine/index.js'), 'utf8');
assert.ok(/_\.or\(\[\{\s*grade:\s*gradeKey\s*\},\s*\{\s*gradeBase:\s*gradeKey/.test(lm),
  'listMine grade filter should use OR');

function targetsFromScript(file) {
  const src = fs.readFileSync(path.join(__dirname, '../..', file), 'utf8');
  const m = src.match(/^TARGETS="([^"]+)"/m);
  assert.ok(m, `${file} should declare TARGETS`);
  return m[1].split(/\s+/).filter(Boolean).sort();
}

assert.deepStrictEqual(
  targetsFromScript('scripts/check-sync.sh'),
  targetsFromScript('scripts/sync-common.sh'),
  'check-sync TARGETS should exactly match sync-common TARGETS'
);

console.log('where + bookOps + sync ok');
