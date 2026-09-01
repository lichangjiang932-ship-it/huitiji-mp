const assert = require('assert');
const fs = require('fs');
const path = require('path');
const { cloudFunctions, DISABLED_CLOUD_FUNCTIONS } = require('../../scripts/cf-files');

const ROOT = path.join(__dirname, '../..');
const sh = fs.readFileSync(path.join(ROOT, 'scripts', 'sync-common.sh'), 'utf8');

// 2026-09：sync-common.sh 已改为委托 sync-common.js（自动发现云函数目录），
// 不再手工维护 TARGETS 列表（手工列表曾两次漏登记新函数：submitReport/syncStreak）。
assert.ok(/exec node[\s\S]*sync-common\.js/.test(sh), 'sync-common.sh 应委托 sync-common.js 自动发现');

// 自动发现的启用清单必须与部署清单同源：已停用目录必须被排除。
const fns = cloudFunctions();
assert.ok(!fns.includes('common'), 'common 是共享真源，不应进入同步目标');
assert.ok(!fns.includes('aiDeepSeekSolve'), 'aiDeepSeekSolve 已停用，不应重新进入同步目标');
assert.deepStrictEqual(DISABLED_CLOUD_FUNCTIONS, new Set(['common', 'aiDeepSeekSolve']));

console.log(`PASS sync-common-targets (自动发现 ${fns.length} 个云函数同步目标)`);
