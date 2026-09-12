// tests/update-wrong-allow.test.js
// 归属类字段（bookId / grade / gradeBase / term）必须走 moveWrong，禁止走 updateWrong*。
// 例外：subject 由 2026-09 起**单独开放给 updateWrong**——AI 讲题会识别学科并需要持久化
// （历史 bug：detail.js 一直带 subject，但白名单不含它，导致「当场看到科目变了、刷新打回原样」）。
// updateWrongMany 仍不接受 subject（批量改学科应走 moveWrong，且它没有白名单枚举校验）。
//
// 同步守卫：tests/conventions/quota-vip-ai-privacy.test.js 也锁了同一件事，改这里要一起改。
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

function allowedBlock(src) {
  const m = src.match(/const ALLOWED\s*=\s*\[([\s\S]*?)\]/);
  assert.ok(m, 'ALLOWED whitelist not found');
  return m[1];
}

// 行内注释与下一个 token 会被逗号切分粘连，故枚举判定一律用「带引号的字面量」而不是 split。
function allowedHas(src, key) {
  return new RegExp(`['"]${key}['"]`).test(allowedBlock(src));
}

// 归属类字段：两个函数都不许有（bookId 决定归属哪一本，必须原子改 bookId + count）
for (const name of ['updateWrong', 'updateWrongMany']) {
  const src = name === 'updateWrong' ? uw : uwm;
  for (const banned of ['bookId', 'grade', 'gradeBase', 'term']) {
    assert.ok(!allowedHas(src, banned),
      `${name} ALLOWED 必须不含 ${banned}（C2: 归属字段必须走 moveWrong）`);
  }
}

// subject：updateWrong 开放（但必须带 SUBJECTS 枚举校验），updateWrongMany 仍禁止
assert.ok(allowedHas(uw, 'subject'),
  'updateWrong ALLOWED 必须含 subject（AI 讲题识别学科要持久化）');
assert.ok(/k === 'subject'/.test(uw),
  'updateWrong cleanField 必须有 subject 分支');
assert.ok(/SUBJECTS\.includes\(/.test(uw.slice(uw.indexOf("k === 'subject'"))),
  'subject 分支必须用 SUBJECTS 白名单过滤，不能直接落库');
assert.ok(!allowedHas(uwm, 'subject'),
  'updateWrongMany ALLOWED 仍不应含 subject（批量改学科走 moveWrong）');

assert.ok(!/'bookId'/.test(uw.replace(/\/\/[^\n]*/g, '')),
  'updateWrong 主代码不应再出现 bookId 字符串（注释里不算）');

// figureRect（AI 识别的图形包围盒）必须在 updateWrong 白名单 + 有清洗分支
{
  assert.ok(allowedHas(uw, 'figureRect'),
    "updateWrong ALLOWED 必须含 'figureRect'（组卷裁图坐标）");
  assert.ok(/k === 'figureRect'/.test(uw),
    'updateWrong cleanField 必须有 figureRect 分支');
  // 清洗分支要校验 nw/nh>0（与 generatePaper.isUsableRect 同口径）
  const branch = uw.slice(uw.indexOf("k === 'figureRect'"));
  assert.ok(/nw\b/.test(branch) && /nh\b/.test(branch),
    'figureRect 分支应校验 nw/nh');
}

// 送审文本不得预截断：字段上限 12000，截到 2500 会让尾部永久免审（text-sec 内部自己分块）
for (const [name, src] of [['updateWrong', uw], ['updateWrongMany', uwm]]) {
  assert.ok(/TS\.check\(cloud, openid, checkBlob, \{ failClosed: true \}\)/.test(src),
    `${name} 写入路径必须 failClosed 送审`);
  const blob = src.slice(src.indexOf('const checkBlob'), src.indexOf('TS.check(cloud, openid, checkBlob'));
  assert.ok(!/\.slice\(\s*0\s*,\s*2500\s*\)/.test(blob),
    `${name} 不得把送审文本预先截断到 2500（会让尾部免审）`);
}

// 前后端 SUBJECTS 必须逐字一致：detail.js 用前端白名单放行、updateWrong 用云端白名单过滤，
// 两份名单一旦漂移，就会出现「前端放行 → 云端当作越界值丢弃」的静默不落库（P0-1 的翻版）。
{
  function subjectsOf(rel) {
    const src = fs.readFileSync(path.join(__dirname, '../..', rel), 'utf8');
    const m = src.match(/const SUBJECTS\s*=\s*\[([^\]]*)\]/);
    assert.ok(m, `${rel} 未找到 SUBJECTS 常量`);
    return m[1].split(',').map(s => s.replace(/['"\s]/g, '')).filter(Boolean).join('|');
  }
  assert.strictEqual(
    subjectsOf('cloudfunctions/common/lib/constants.js'),
    subjectsOf('miniprogram/utils/constants.js'),
    '前后端 SUBJECTS 名单必须一致（否则 AI 学科会被云端静默丢弃）'
  );
}

console.log('update-wrong-allow ok');
