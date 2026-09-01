// audit4-D: 写云函数 + 读聚合云函数必须接 rate-limit
const assert = require('assert');
const fs = require('fs');
const path = require('path');

const TARGETS = [
  'addWrong', 'aiAnalyzeWrong', 'eraseHandwriting', 'composeAndSave',
  'updateWrong', 'updateWrongMany', 'moveWrong', 'vipOrder',
  'generatePaper',
  // batch1-5 补齐：原缺失 rate-limit 的 6 个云函数
  'listMine', 'quickstart', 'setProfile', 'delWrong', 'delPaper', 'deleteAccount'
];

for (const fn of TARGETS) {
  const src = fs.readFileSync(
    path.join(__dirname, `../../cloudfunctions/${fn}/index.js`),
    'utf8'
  );
  // require rate-limit（顶层或函数内皆可）
  assert.ok(
    /require\(['"]\.\/_shared\/rate-limit['"]\)/.test(src),
    `${fn} should require ./_shared/rate-limit`
  );
  // 调用 RL.allow(db, key, windowMs, limit) 形式
  assert.ok(
    new RegExp(`RL\\.allow\\(\\s*db\\s*,\\s*['"\`]${fn}:['"\`]?\\s*\\+\\s*openid`).test(src),
    `${fn} should call RL.allow(db, '${fn}:' + openid, ...)`
  );
  // 命中限频必须 fail-closed 返 rate_limited
  assert.ok(
    /code:\s*['"]rate_limited['"]/.test(src),
    `${fn} should return code:'rate_limited' on RL hit`
  );
}

console.log(`rate-limit coverage ok (${TARGETS.length} cloud functions)`);
