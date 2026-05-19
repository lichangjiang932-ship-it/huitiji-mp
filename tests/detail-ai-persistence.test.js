const assert = require('assert');
const fs = require('fs');
const path = require('path');

const src = fs.readFileSync(path.join(__dirname, '../miniprogram/pages/detail/detail.js'), 'utf8');
const callIdx = src.indexOf("C.call('updateWrong'");
assert.ok(callIdx >= 0, 'detail.js should persist AI result through updateWrong');
const chunk = src.slice(callIdx, callIdx + 500);
for (const key of ['aiAnswer', 'aiExplain', 'aiSteps', 'aiPlan', 'knowledge', 'aiHint', 'tags']) {
  assert.ok(chunk.includes(key), `updateWrong patch should include ${key}`);
}
console.log('detail AI persistence patch ok');
