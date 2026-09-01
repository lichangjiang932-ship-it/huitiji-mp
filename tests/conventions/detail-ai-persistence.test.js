const assert = require('assert');
const fs = require('fs');
const path = require('path');

const src = fs.readFileSync(path.join(__dirname, '../../miniprogram/pages/detail/detail.js'), 'utf8');
// AI 提取路径是第 2 个 updateWrong 调用（1=picker, 2=AI, 3=recordPractice）。
// 用正则找含 aiAnswer 的那个。
const regex = /C\.call\('updateWrong'[\s\S]{0,800}aiAnswer[\s\S]{0,400}/;
const match = src.match(regex);
assert.ok(match, 'detail.js should persist AI result through updateWrong');
const chunk = match[0];
for (const key of ['aiAnswer', 'aiExplain', 'aiSteps', 'aiPlan', 'knowledge', 'aiHint', 'tags']) {
  assert.ok(chunk.includes(key), `updateWrong patch should include ${key}`);
}
console.log('detail AI persistence patch ok');
