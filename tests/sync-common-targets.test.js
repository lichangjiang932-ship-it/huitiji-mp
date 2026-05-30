const assert = require('assert');
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const sh = fs.readFileSync(path.join(ROOT, 'scripts', 'sync-common.sh'), 'utf8');

const m = sh.match(/^TARGETS="([^"]+)"/m);
assert.ok(m, 'TARGETS 变量未找到');
const targets = m[1].split(/\s+/).filter(Boolean);

const cfDir = path.join(ROOT, 'cloudfunctions');
const fns = fs.readdirSync(cfDir)
  .filter(d => fs.statSync(path.join(cfDir, d)).isDirectory())
  .filter(d => d !== 'common');

const missing = fns.filter(f => !targets.includes(f));
assert.deepStrictEqual(missing, [], 'sync-common.sh TARGETS 缺：' + missing.join(','));

console.log(`PASS sync-common-targets (检查 ${fns.length} 个云函数都在 TARGETS 内)`);
