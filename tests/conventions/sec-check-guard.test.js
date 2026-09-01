// tests/sec-check-guard.test.js · B2 守卫
// 锁定 aiAnalyzeWrong AI 输出 + updateWrong 用户写入 的 msgSecCheck 链路存在
const assert = require('assert');
const fs = require('fs');
const path = require('path');

function readCf(name) {
  return fs.readFileSync(path.join(__dirname, '../..', 'cloudfunctions', name, 'index.js'), 'utf8');
}

const ai = readCf('aiAnalyzeWrong');
assert.ok(/runAIOutputSecCheck\s*\(/.test(ai), 'aiAnalyzeWrong 应调 runAIOutputSecCheck');
// 应包含 ocrText / explain / steps / plan 拼 blob
['parsed\\.ocrText', 'parsed\\.explain', 'parsed\\.steps', 'parsed\\.plan', 'parsed\\.answer'].forEach(k => {
  assert.ok(new RegExp(k).test(ai), `runAIOutputSecCheck blob 应含 ${k}`);
});
// fail-closed：拦截要 return blockedRes 才进入 ok:true 路径
assert.ok(/blockedRes\s*=\s*await\s+runAIOutputSecCheck/.test(ai), 'AI 输出 secCheck 结果应阻断');
assert.ok(/if\s*\(\s*blockedRes\s*\)\s*return\s+blockedRes/.test(ai), 'blockedRes 必须 return');

const uw = readCf('updateWrong');
assert.ok(/TS\.check\(/.test(uw), 'updateWrong 应调 TS.check');
// blob 应含 title/aiHint/ocrText/answer/aiAnswer/aiExplain
['title','aiHint','ocrText','answer','aiAnswer','aiExplain'].forEach(k => {
  assert.ok(new RegExp(`['"\`]${k}['"\`]`).test(uw), `updateWrong checkBlob 应含 ${k}`);
});

console.log('sec-check guard ok');
