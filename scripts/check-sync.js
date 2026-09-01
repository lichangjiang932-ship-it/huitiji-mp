#!/usr/bin/env node
'use strict';

const fs = require('fs');
const path = require('path');
const { CLOUD_ROOT, COMMON_LIB, cloudFunctions } = require('./cf-files');

if (!fs.existsSync(COMMON_LIB)) {
  console.error(`[check-sync] ERROR: source dir not found: ${COMMON_LIB}`);
  process.exit(1);
}

const sourceFiles = fs.readdirSync(COMMON_LIB).filter(name => name.endsWith('.js'));
const failures = [];
cloudFunctions().forEach(name => {
  const shared = path.join(CLOUD_ROOT, name, '_shared');
  sourceFiles.forEach(file => {
    const source = path.join(COMMON_LIB, file);
    const target = path.join(shared, file);
    if (!fs.existsSync(target)) {
      failures.push(`MISSING: cloudfunctions/${name}/_shared/${file}`);
      return;
    }
    if (!fs.readFileSync(source).equals(fs.readFileSync(target))) {
      failures.push(`DRIFT: cloudfunctions/${name}/_shared/${file} 与 common/lib/${file} 不一致`);
    }
  });
});

if (failures.length) {
  failures.forEach(message => console.error(`[check-sync] ${message}`));
  console.error('\n[check-sync] 共享模块未同步。请跑：npm run sync');
  process.exit(1);
}
console.log('[check-sync] _shared 与 common/lib 全部一致');
