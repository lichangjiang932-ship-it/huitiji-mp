// Batch I · 第六轮（心理/财务/数据/法务）
const assert = require('assert');
const fs = require('fs');
const path = require('path');
function read(p) { return fs.readFileSync(path.join(__dirname, '../..', p), 'utf8'); }
function exists(p) { return fs.existsSync(path.join(__dirname, '../..', p)); }

// I3 配额
const ai = read('cloudfunctions/aiAnalyzeWrong/index.js');
assert.ok(/ai_quota/.test(ai), 'aiAnalyzeWrong should use ai_quota collection for daily limit');
assert.ok(/200|VIP/.test(ai) && /20/.test(ai), 'aiAnalyzeWrong should differentiate VIP vs free quota');

// I7 内容安全
assert.ok(/imgSecCheck/.test(ai), 'aiAnalyzeWrong should call imgSecCheck');
assert.ok(exists('cloudfunctions/secCheck/index.js'), 'secCheck cloudfn missing');
const sec = read('cloudfunctions/secCheck/index.js');
assert.ok(/msgSecCheck/.test(sec) && /imgSecCheck/.test(sec), 'secCheck should expose both text/image check');
assert.ok(/87014/.test(sec), 'secCheck should handle WeChat 87014 risky code');

// I5 + I6 subject 白名单 (采纳 SUBJECTS 常量 或 旧 SUBJECT_WHITELIST)
// 注：归属类字段 bookId/grade/gradeBase/term 走 moveWrong。
// subject 自 2026-09 起对 updateWrong **单独开放**（AI 讲题识别学科需持久化，
// 历史 bug 是前端一直带 subject 但白名单不含 → 静默丢弃），但必须经 SUBJECTS 枚举过滤；
// updateWrongMany 仍不接受 subject。见 tests/conventions/update-wrong-allow.test.js。
for (const fp of ['cloudfunctions/addWrong/index.js', 'cloudfunctions/aiAnalyzeWrong/index.js']) {
  const s = read(fp);
  assert.ok((/SUBJECT_WHITELIST/.test(s) || /\bSUBJECTS\b/.test(s)) && /normalizeSubject/.test(s),
    `${fp} should enforce subject whitelist (SUBJECTS 或 SUBJECT_WHITELIST)`);
}
// updateWrong 允许 subject 但必须过滤；updateWrongMany 必须整体拒绝 subject
{
  const uwSrc = read('cloudfunctions/updateWrong/index.js');
  assert.ok(/['"]subject['"]/.test(uwSrc.match(/const ALLOWED = \[[\s\S]*?\]/)[0]),
    'updateWrong 应允许 subject（AI 识别学科要持久化）');
  assert.ok(/SUBJECTS\.includes\(/.test(uwSrc.slice(uwSrc.indexOf("k === 'subject'"))),
    'updateWrong 的 subject 必须过 SUBJECTS 白名单，不能直接落库');
  const uwmSrc = read('cloudfunctions/updateWrongMany/index.js');
  assert.ok(/ALLOWED/.test(uwmSrc) && !/['"]subject['"]/.test(uwmSrc.match(/const ALLOWED = \[[\s\S]*?\]/)[0]),
    'updateWrongMany 不应允许更新 subject（批量改学科走 moveWrong）');
}

// I9 nickname 内容审核
const pe = read('miniprogram/packageMore/profile-edit/profile-edit.js');
assert.ok(/secCheck/.test(pe) && /nickname/.test(pe),
  'profile-edit should call secCheck on nickname');

// I1 温和文案
const dxml = read('miniprogram/pages/detail/detail.wxml');
assert.ok(/会了/.test(dxml) && /还要练/.test(dxml),
  'detail buttons should use 会了/还要练 (gentler)');
assert.ok(!/又错了/.test(dxml), 'detail should not have 又错了 (punitive)');

// I4 analyzing 重置
const djs = read('miniprogram/pages/detail/detail.js');
assert.ok(/analyzing: false.*onLoad|onLoad.*analyzing: false/s.test(djs) || /id: q\.id, analyzing: false/.test(djs),
  'detail.onLoad should reset analyzing flag');

// I2 friendly 推广
assert.ok(/friendly/.test(read('miniprogram/pages/home/home.js')),
  'home should use friendly()');
assert.ok(/friendly/.test(read('miniprogram/packageMore/vip/vip.js')),
  'vip should use friendly()');

// I10 备案号文案
const set = read('miniprogram/packageMore/settings/settings.wxml');
assert.ok(!/备案号：本地演示版/.test(set), 'settings should not lie about 备案号');

// 部署脚本
assert.ok(/secCheck/.test(read('scripts/redeploy-cloudfunctions.sh')),
  'deploy script should include secCheck');

console.log('I batch ok');
