// tests/update-wrong-allow.test.js
// 验证 updateWrong / updateWrongMany 不再接受归属类字段 (bookId / subject / grade / gradeBase / term)
const assert = require('assert');
const fs = require('fs');
const path = require('path');

const uw = fs.readFileSync(
  path.join(__dirname, '../..', 'cloudfunctions', 'updateWrong', 'index.js'),
  'utf8'
);
const uwm = fs.readFileSync(
  path.join(__dirname, '../..', 'cloudfunctions', 'updateWrongMany', 'index.js'),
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

// figureRect（AI 识别的图形包围盒）必须在 updateWrong 白名单 + 有清洗分支
{
  // 注：extractAllowed 会把行内注释与下一个 token 粘连（既有解析怪癖，BANNED 检查不受影响），
  // 故这里改用「ALLOWED 块文本里出现带引号的 'figureRect'」来判定，与下方 cleanField 正则同风格。
  const allowedBlock = uw.match(/const ALLOWED\s*=\s*\[([\s\S]*?)\]/)[1];
  assert.ok(/['"]figureRect['"]/.test(allowedBlock),
    "updateWrong ALLOWED 必须含 'figureRect'（组卷裁图坐标）");
  assert.ok(/k === 'figureRect'/.test(uw),
    'updateWrong cleanField 必须有 figureRect 分支');
  // 清洗分支要校验 nw/nh>0（与 generatePaper.isUsableRect 同口径）
  const branch = uw.slice(uw.indexOf("k === 'figureRect'"));
  assert.ok(/nw\b/.test(branch) && /nh\b/.test(branch),
    'figureRect 分支应校验 nw/nh');
}

console.log('update-wrong-allow ok');
