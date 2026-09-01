const assert = require('assert');
const fs = require('fs');
const path = require('path');
const read = (p) => fs.readFileSync(path.join(__dirname, '../..', p), 'utf8');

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
// 2026-07 合并：原子扣减实现移到 _shared/quota（全仓单一实现），
// aiAnalyzeWrong.chargeQuota 只算 tier/limit 再委托，故事务断言改在共享模块上验。
const sharedQuota = read('cloudfunctions/common/lib/quota.js');
assert.ok(/runTransaction/.test(sharedQuota), 'ai quota should prefer db.runTransaction for first-create concurrency');
assert.ok(/chargeQuota/.test(ai), 'ai quota logic should be isolated in chargeQuota helper');
assert.ok(/chargeDailyQuota\(db, \{/.test(ai), 'ai quota must delegate to the shared _shared/quota implementation');
assert.ok(!/async function chargeQuota\(openid\)[\s\S]{0,4000}runTransaction/.test(ai),
  'aiAnalyzeWrong must not re-inline its own transactional quota implementation');
assert.ok(!/quotaCharged/.test(ai), 'ai quota should not keep unused quotaCharged state');
assert.ok(/guardNotDeleting\(db,\s*openid\)/.test(ai),
  'aiAnalyzeWrong should reject account-deleting users before external AI work');

const gp = read('cloudfunctions/generatePaper/index.js');
assert.ok(/guardNotDeleting\(db,\s*openid\)/.test(gp),
  'generatePaper should reject account-deleting users before rendering/uploading PDFs');

const up = read('cloudfunctions/updateWrong/index.js');
assert.ok(/if \(!openid\) return \{ ok: false, code: 'unauthenticated'/.test(up),
  'updateWrong should explicitly reject anonymous callers before account guard/rate-limit');

const dw = read('cloudfunctions/delWrong/index.js');
assert.ok(/if \(!openid\) return \{ ok: false, code: 'unauthenticated'/.test(dw),
  'delWrong should explicitly reject anonymous callers before account guard');

console.log('backend hardening ok');
