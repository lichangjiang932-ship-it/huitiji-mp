// audit4-A: setProfile 必须接 account-guard，防注销中改 aiConsent / ageGroup
const assert = require('assert');
const fs = require('fs');
const path = require('path');

const src = fs.readFileSync(path.join(__dirname, '../../cloudfunctions/setProfile/index.js'), 'utf8');

assert.ok(
  /require\(['"]\.\/_shared\/account-guard['"]\)/.test(src),
  'setProfile should require ./_shared/account-guard'
);
assert.ok(
  /guardNotDeleting\(db,\s*openid\)/.test(src),
  'setProfile should call guardNotDeleting(db, openid)'
);

// guard 必须在 patch 构造之前（早返），用源码顺序粗略验证：
const guardIdx = src.search(/guardNotDeleting/);
const patchIdx = src.search(/const patch\s*=\s*\{\}/);
assert.ok(
  guardIdx > 0 && patchIdx > 0 && guardIdx < patchIdx,
  'guardNotDeleting must be called before building patch (fail-fast)'
);

// _shared 应有 account-guard.js（sync 后生效）
const sharedPath = path.join(__dirname, '../../cloudfunctions/setProfile/_shared/account-guard.js');
assert.ok(
  fs.existsSync(sharedPath),
  'cloudfunctions/setProfile/_shared/account-guard.js missing — run npm run sync'
);

console.log('setProfile account-guard ok');
