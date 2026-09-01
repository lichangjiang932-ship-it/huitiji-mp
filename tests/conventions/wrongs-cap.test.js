// audit4-E: addWrong 必须检查 wrongs 单用户总量上限
const assert = require('assert');
const fs = require('fs');
const path = require('path');

const addSrc = fs.readFileSync(
  path.join(__dirname, '../../cloudfunctions/addWrong/index.js'), 'utf8');
const constSrc = fs.readFileSync(
  path.join(__dirname, '../../cloudfunctions/common/lib/constants.js'), 'utf8');

// 常量定义存在 + 是数字
assert.ok(
  /MAX_WRONGS_PER_USER\s*=\s*\d+/.test(constSrc),
  'constants.js should define MAX_WRONGS_PER_USER as a number'
);
const m = constSrc.match(/MAX_WRONGS_PER_USER\s*=\s*(\d+)/);
const limit = parseInt(m[1], 10);
assert.ok(limit >= 5000 && limit <= 50000,
  `MAX_WRONGS_PER_USER should be a sane range (5000~50000), got ${limit}`);

// constants 必须 export
assert.ok(
  /module\.exports\s*=\s*\{[^}]*MAX_WRONGS_PER_USER/.test(constSrc),
  'constants.js should export MAX_WRONGS_PER_USER'
);

// addWrong 必须 import 并使用
assert.ok(
  /MAX_WRONGS_PER_USER/.test(addSrc),
  'addWrong should reference MAX_WRONGS_PER_USER'
);
assert.ok(
  /collection\(['"]wrongs['"]\)\.where\(\s*\{\s*_openid:\s*openid\s*\}\s*\)\.count\(\)/.test(addSrc),
  'addWrong should count wrongs by _openid'
);
assert.ok(
  /code:\s*['"]wrongs_over_limit['"]/.test(addSrc),
  'addWrong should return code:wrongs_over_limit when over cap'
);
// 检查必须在 add({...}) 写入之前
const checkIdx = addSrc.search(/wrongs_over_limit/);
const addIdx = addSrc.search(/db\.collection\(['"]wrongs['"]\)\.add\(/);
assert.ok(
  checkIdx > 0 && addIdx > 0 && checkIdx < addIdx,
  'wrongs_over_limit check must happen before wrongs.add()'
);

// _shared/constants.js 同步后应包含常量（防忘 npm run sync）
const sharedConst = path.join(__dirname,
  '../../cloudfunctions/addWrong/_shared/constants.js');
if (fs.existsSync(sharedConst)) {
  const s = fs.readFileSync(sharedConst, 'utf8');
  assert.ok(
    /MAX_WRONGS_PER_USER/.test(s),
    'cloudfunctions/addWrong/_shared/constants.js missing MAX_WRONGS_PER_USER — run npm run sync'
  );
}

console.log(`wrongs cap ok (limit=${limit})`);
