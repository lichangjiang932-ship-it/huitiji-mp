#!/usr/bin/env node
'use strict';

const fs = require('fs');
const path = require('path');
const { CLOUD_ROOT, COMMON_LIB, cloudFunctions } = require('./cf-files');

if (!fs.existsSync(COMMON_LIB)) {
  throw new Error(`source dir not found: ${COMMON_LIB}`);
}

const sourceFiles = fs.readdirSync(COMMON_LIB).filter(name => name.endsWith('.js'));
const targets = cloudFunctions();
targets.forEach(name => {
  const shared = path.join(CLOUD_ROOT, name, '_shared');
  fs.mkdirSync(shared, { recursive: true });
  sourceFiles.forEach(file => fs.copyFileSync(path.join(COMMON_LIB, file), path.join(shared, file)));
});

console.log(`synced common/lib → ${targets.length} cloud function(s)`);
