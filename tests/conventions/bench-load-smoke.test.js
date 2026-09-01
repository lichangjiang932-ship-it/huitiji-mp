// tests/bench-load-smoke.test.js · D3 守卫: 脚本 dryRun 模式可跑
const assert = require('assert');
const { spawnSync } = require('child_process');
const path = require('path');

const r = spawnSync('node', [
  path.join(__dirname, '../../scripts/bench-load.js'),
  '--c', '5',
  '--rounds', '2',
  '--dryRun'
], { encoding: 'utf8', timeout: 10000 });

assert.strictEqual(r.status, 0, `exit code 0, got ${r.status}: ${r.stderr}`);
assert.ok(/total=10/.test(r.stdout), 'should show total=10 (5 conc × 2 rounds)');
assert.ok(/p50=/.test(r.stdout), 'should show p50');
assert.ok(/p95=/.test(r.stdout), 'should show p95');
assert.ok(/p99=/.test(r.stdout), 'should show p99');
assert.ok(/qps=/.test(r.stdout), 'should show qps');

// 报告文件
const fs = require('fs');
const out = path.join(__dirname, '../../bench-report.json');
assert.ok(fs.existsSync(out), 'should write bench-report.json');
const rep = JSON.parse(fs.readFileSync(out, 'utf8'));
assert.ok(Array.isArray(rep.scenarios) && rep.scenarios.length === 3, 'should have 3 scenarios');
assert.strictEqual(rep.CONCURRENCY, 5);
assert.strictEqual(rep.ROUNDS, 2);

console.log('bench-load smoke ok');
