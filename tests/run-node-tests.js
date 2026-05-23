const { spawnSync } = require('child_process');
const fs = require('fs');
const path = require('path');

const testsDir = __dirname;
const files = fs.readdirSync(testsDir)
  .filter(name => /\.test\.js$/.test(name))
  .sort();

const failed = [];

for (const file of files) {
  const abs = path.join(testsDir, file);
  const result = spawnSync(process.execPath, [abs], { stdio: 'inherit' });
  if (result.status !== 0) failed.push(file);
}

if (failed.length) {
  console.error(`Failed ${failed.length} test file(s): ${failed.join(', ')}`);
  process.exit(1);
}

console.log(`All ${files.length} node-style test files passed`);
