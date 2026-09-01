// tests/path-guard-strict.test.js
// Strict mode must enforce the documented parent-directory allowlist.
const assert = require('assert');
const path = require('path');

const { isOwnedPathStrict } = require(
  path.join(__dirname, '..', 'cloudfunctions', 'common', 'lib', 'path-guard.js')
);

const OPENID = 'oABC';

assert.strictEqual(
  isOwnedPathStrict(`cloud://e.bucket/users/${OPENID}/x.jpg`, OPENID),
  true,
  'users/{openid}/... should be allowed in strict mode'
);

assert.strictEqual(
  isOwnedPathStrict(`cloud://e.bucket/wrongs/${OPENID}/x.jpg`, OPENID),
  true,
  'wrongs/{openid}/... should be allowed in strict mode'
);

assert.strictEqual(
  isOwnedPathStrict(`cloud://e.bucket/answer/${OPENID}/x.jpg`, OPENID),
  true,
  'answer/{openid}/... should be allowed (shootAnswer 上传前缀，AI 答案比对要读它)'
);

assert.strictEqual(isOwnedPathStrict(`cloud://e.bucket/paper-analysis/${OPENID}/1.jpg`, OPENID), true,
  'paper-analysis upload prefix should be allowed');
assert.strictEqual(isOwnedPathStrict(`cloud://e.bucket/quark-figure/${OPENID}/1.jpg`, OPENID), true,
  'quark figure output prefix should be allowed');
assert.strictEqual(isOwnedPathStrict(`cloud://e.bucket/images/user/${OPENID}/cover.jpg`, OPENID), true,
  'existing custom-cover prefix images/user/{openid} should be allowed');
assert.strictEqual(isOwnedPathStrict(`paper-analysis/${OPENID}/1.jpg`, OPENID), false,
  'strict mode must reject non-cloud relative paths');
assert.strictEqual(isOwnedPathStrict(`cloud://e.bucket/paper-analysis/${OPENID}/../OTHER/1.jpg`, OPENID), false,
  'strict mode must reject traversal-like segments');

assert.strictEqual(
  isOwnedPathStrict(`cloud://e.bucket/random/${OPENID}/x.jpg`, OPENID),
  false,
  'unknown parent directories must be rejected in strict mode'
);

assert.strictEqual(
  isOwnedPathStrict(`cloud://e.bucket/${OPENID}/x.jpg`, OPENID),
  false,
  'top-level openid directories must be rejected in strict mode'
);

console.log('path-guard strict ok');
