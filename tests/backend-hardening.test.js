const assert = require('assert');
const fs = require('fs');
const path = require('path');
const read = (p) => fs.readFileSync(path.join(__dirname, '..', p), 'utf8');

const mv = read('cloudfunctions/moveWrong/index.js');
assert.ok(/function cleanString/.test(mv) && /function cleanIdList/.test(mv),
  'moveWrong should sanitize string ids');
assert.ok(/if \(!openid\) return \{ ok: false,(?:\s*code:\s*'[a-z_]+',)?\s*msg: '未登录'/.test(mv),
  'moveWrong should reject anonymous callers');
assert.ok(/books'\)\.doc\(target\)\.get/.test(mv) && /_openid !== openid/.test(mv),
  'moveWrong should verify target book ownership');
assert.ok(/foundCount !== list\.length/.test(mv),
  'moveWrong should reject partial/no-permission ids instead of partial moving');
assert.ok(!/const \{ ids, targetBookId \} = event/.test(mv),
  'moveWrong should not use raw event ids directly');

const ai = read('cloudfunctions/aiAnalyzeWrong/index.js');
assert.ok(/runTransaction/.test(ai), 'ai quota should prefer db.runTransaction for first-create concurrency');
assert.ok(/chargeQuota/.test(ai), 'ai quota logic should be isolated in chargeQuota helper');
assert.ok(!/quotaCharged/.test(ai), 'ai quota should not keep unused quotaCharged state');

console.log('backend hardening ok');
