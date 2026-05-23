// tests/update-wrong-allow.test.js
// 验证 updateWrong / updateWrongMany 不再接受归属类字段 (bookId / subject / grade / gradeBase / term)
const assert = require('assert');
const fs = require('fs');
const path = require('path');

const uw = fs.readFileSync(
  path.join(__dirname, '..', 'cloudfunctions', 'updateWrong', 'index.js'),
  'utf8'
);
const uwm = fs.readFileSync(
  path.join(__dirname, '..', 'cloudfunctions', 'updateWrongMany', 'index.js'),
  'utf8'
);

function extractAllowed(src) {
  const m = src.match(/const ALLOWED\s*=\s*\[([\s\S]*?)\]/);
  assert.ok(m, 'ALLOWED whitelist not found');
  return m[1].split(',').map(s => s.replace(/['"\s]/g, '')).filter(Boolean);
}

const BANNED = ['bookId', 'subject', 'grade', 'gradeBase', 'term'];

for (const name of ['updateWrong', 'updateWrongMany']) {
  const src = name === 'updateWrong' ? uw : uwm;
  const allowed = extractAllowed(src);
  for (const banned of BANNED) {
    assert.ok(!allowed.includes(banned),
      `${name} ALLOWED 必须不含 ${banned}（C2: 归属字段必须走 moveWrong）`);
  }
}

// 双保险：cleanField 内部也不应再处理 subject / grade / bookId
assert.ok(!/k === 'subject'/.test(uw), 'updateWrong cleanField 不应保留 subject 分支');
assert.ok(!/'bookId'/.test(uw.replace(/\/\/[^\n]*/g, '')),
  'updateWrong 主代码不应再出现 bookId 字符串（注释里不算）');

console.log('update-wrong-allow ok');
