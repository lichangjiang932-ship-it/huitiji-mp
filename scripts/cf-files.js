'use strict';

const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const CLOUD_ROOT = path.join(ROOT, 'cloudfunctions');
const COMMON_LIB = path.join(CLOUD_ROOT, 'common', 'lib');
// 不参与 common/lib 同步的目录：
// - common：真源本身，复制给自己没有意义
// - aiDeepSeekSolve：早期异步解题实验，只有残留 _shared/，没有 index.js / package.json
const DISABLED_CLOUD_FUNCTIONS = new Set(['common', 'aiDeepSeekSolve']);

function cloudFunctions() {
  return fs.readdirSync(CLOUD_ROOT, { withFileTypes: true })
    .filter(entry => entry.isDirectory() && !DISABLED_CLOUD_FUNCTIONS.has(entry.name))
    .map(entry => entry.name)
    .sort();
}

function jsFiles(dir, skipDirs = new Set()) {
  const files = [];
  fs.readdirSync(dir, { withFileTypes: true }).forEach(entry => {
    if (skipDirs.has(entry.name)) return;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) files.push(...jsFiles(full, skipDirs));
    else if (entry.isFile() && entry.name.endsWith('.js')) files.push(full);
  });
  return files;
}

module.exports = { ROOT, CLOUD_ROOT, COMMON_LIB, DISABLED_CLOUD_FUNCTIONS, cloudFunctions, jsFiles };
