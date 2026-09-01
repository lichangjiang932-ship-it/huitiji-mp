#!/usr/bin/env node
'use strict';

const fs = require('fs');
const path = require('path');
const { builtinModules } = require('module');
const { CLOUD_ROOT, ROOT, cloudFunctions, jsFiles } = require('./cf-files');

const builtins = new Set(builtinModules.concat(builtinModules.map(name => `node:${name}`)));
const failures = [];
const sdkVersions = new Set();

function topLevelPackage(request) {
  if (request.startsWith('@')) return request.split('/').slice(0, 2).join('/');
  return request.split('/')[0];
}

function requires(source) {
  const found = [];
  const pattern = /require\(\s*['"]([^'"]+)['"]\s*\)/g;
  let match;
  while ((match = pattern.exec(source))) found.push(match[1]);
  return found;
}

console.log('[check-cf-deps] 1/3  wx-server-sdk 版本统一');
cloudFunctions().forEach(name => {
  const packagePath = path.join(CLOUD_ROOT, name, 'package.json');
  if (!fs.existsSync(packagePath)) {
    failures.push(`cloudfunctions/${name}/package.json 不存在`);
    return;
  }
  const pkg = JSON.parse(fs.readFileSync(packagePath, 'utf8'));
  const version = pkg.dependencies && pkg.dependencies['wx-server-sdk'];
  if (version) sdkVersions.add(version);
});
if (sdkVersions.size !== 1) failures.push(`wx-server-sdk 版本不统一：${[...sdkVersions].join(', ')}`);
else console.log(`  [ok]  统一版本：${[...sdkVersions][0]}`);

console.log('[check-cf-deps] 2/3  _shared/ 引用 vs 文件存在');
console.log('[check-cf-deps] 3/3  npm 依赖 declared check');
cloudFunctions().forEach(name => {
  const functionRoot = path.join(CLOUD_ROOT, name);
  const packagePath = path.join(functionRoot, 'package.json');
  if (!fs.existsSync(packagePath)) return;
  const pkg = JSON.parse(fs.readFileSync(packagePath, 'utf8'));
  const declared = new Set(Object.keys({
    ...(pkg.dependencies || {}),
    ...(pkg.optionalDependencies || {}),
    ...(pkg.devDependencies || {})
  }));
  jsFiles(functionRoot, new Set(['_shared', 'node_modules'])).forEach(file => {
    const source = fs.readFileSync(file, 'utf8');
    requires(source).forEach(request => {
      const relative = path.relative(ROOT, file).replace(/\\/g, '/');
      if (request.startsWith('./_shared/')) {
        const target = path.resolve(path.dirname(file), request);
        if (!fs.existsSync(target) && !fs.existsSync(`${target}.js`)) {
          failures.push(`${relative} → 引用 ${request} 但文件不存在`);
        }
        return;
      }
      if (request.startsWith('.') || path.isAbsolute(request) || builtins.has(request)) return;
      const dependency = topLevelPackage(request);
      if (!declared.has(dependency)) {
        failures.push(`${relative} → require('${request}') 但 package.json 未声明 "${dependency}"`);
      }
    });
  });
});

if (failures.length) {
  failures.forEach(message => console.error(`  [FAIL] ${message}`));
  console.error('[check-cf-deps] FAILED');
  process.exit(1);
}
console.log('[check-cf-deps] all ok');
