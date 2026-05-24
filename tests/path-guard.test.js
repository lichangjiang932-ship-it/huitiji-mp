// tests/path-guard.test.js
// 验证 cloudfunctions/common/lib/path-guard.js 的归属判定逻辑
const assert = require('assert');
const path = require('path');

const { isOwnedPath, isCanonicalPath } = require(
  path.join(__dirname, '..', 'cloudfunctions', 'common', 'lib', 'path-guard.js')
);

const OPENID = 'oABC';
const VICTIM = 'oVICTIM';

// C7 修复关键 case：把目标 openid 拼进文件名应该被拒绝
assert.strictEqual(
  isOwnedPath(`cloud://e.bucket/wrongs/${VICTIM}/foo_${OPENID}_x.jpg`, OPENID),
  false,
  '拼名子串攻击必须被拒'
);

// tmp 通配应被拒（C7）
assert.strictEqual(
  isOwnedPath('cloud://e.bucket/tmp/anything.jpg', OPENID),
  false,
  'tmp/ 通配应被拒'
);

// 规范路径应通过
assert.strictEqual(
  isOwnedPath(`cloud://e.bucket/users/${OPENID}/wrongs/x.jpg`, OPENID),
  true,
  '规范 users/{openid}/ 路径应通过'
);

// 兼容旧 tmp/{openid}/... （openid 作为段）
assert.strictEqual(
  isOwnedPath(`tmp/${OPENID}/x.jpg`, OPENID),
  true,
  'tmp/{openid}/x.jpg 旧路径应通过（openid 作为段）'
);

// 兼容 wrongs/{openid}/x.jpg
assert.strictEqual(
  isOwnedPath(`cloud://e.bucket/wrongs/${OPENID}/x.jpg`, OPENID),
  true
);

// 空/异常输入
assert.strictEqual(isOwnedPath('', OPENID), false);
assert.strictEqual(isOwnedPath(null, OPENID), false);
assert.strictEqual(isOwnedPath('cloud://e/x.jpg', ''), false);
assert.strictEqual(isOwnedPath('cloud://e/x.jpg', null), false);

// 别人的路径段不能误判
assert.strictEqual(
  isOwnedPath(`cloud://e.bucket/users/${VICTIM}/wrongs/x.jpg`, OPENID),
  false
);

// 子串绕过：openid 是另一段的前缀
assert.strictEqual(
  isOwnedPath(`cloud://e.bucket/users/${OPENID}EXT/wrongs/x.jpg`, OPENID),
  false,
  'openid 仅作前缀不算段匹配'
);

// canonical 模式
assert.strictEqual(
  isCanonicalPath(`cloud://e.bucket/users/${OPENID}/wrongs/x.jpg`, OPENID),
  true
);
assert.strictEqual(
  isCanonicalPath(`cloud://e.bucket/wrongs/${OPENID}/x.jpg`, OPENID),
  false,
  '非 users/ 前缀不算 canonical'
);
assert.strictEqual(
  isCanonicalPath(`cloud://e.bucket/users/${VICTIM}/wrongs/${OPENID}.jpg`, OPENID),
  false
);

// P1-7 追加：边界 case
// 空串 / null / undefined
assert.strictEqual(isOwnedPath('', OPENID), false);
assert.strictEqual(isOwnedPath(null, OPENID), false);
assert.strictEqual(isOwnedPath(undefined, OPENID), false);
assert.strictEqual(isOwnedPath(`cloud://e.bucket/x/${OPENID}/y.jpg`, ''), false);
assert.strictEqual(isOwnedPath(`cloud://e.bucket/x/${OPENID}/y.jpg`, null), false);

// 纯分隔符 / 连续斜杠
// 连续斜杠不会产生空段后被误判为 openid
assert.strictEqual(isOwnedPath(`cloud://e.bucket//${OPENID}//x.jpg`, OPENID), true,
  '多斜杠中间 openid 段仕然可以被识别为所有者');
assert.strictEqual(isOwnedPath('////', OPENID), false);
assert.strictEqual(isOwnedPath('/', OPENID), false);

// 大小写敏感：openid 本身是区分大小写的
assert.strictEqual(
  isOwnedPath(`cloud://e.bucket/users/${OPENID.toUpperCase()}/x.jpg`, OPENID),
  false,
  'openid 大小写不同不能被识别为同一人'
);

// 中文 / unicode 文件名不干扰段匹配
assert.strictEqual(
  isOwnedPath(`cloud://e.bucket/${OPENID}/中文错题.jpg`, OPENID),
  true
);
assert.strictEqual(
  isOwnedPath(`cloud://e.bucket/${OPENID}/📝 photo (1).png`, OPENID),
  true
);

// query string / fragment 不能产生伪造 openid 段
assert.strictEqual(
  isOwnedPath(`cloud://e.bucket/users/${VICTIM}/x.jpg?openid=${OPENID}`, OPENID),
  false,
  'query string 不能偽造 openid 所有权'
);
assert.strictEqual(
  isOwnedPath(`cloud://e.bucket/users/${VICTIM}/x.jpg#${OPENID}`, OPENID),
  false,
  'fragment 不能偽造 openid 所有权'
);

console.log('path-guard ok');
