#!/usr/bin/env node
'use strict';

const fs = require('fs');
const path = require('path');
const { CLOUD_ROOT, COMMON_LIB, cloudFunctions, requiredSharedModules } = require('./cf-files');

if (!fs.existsSync(COMMON_LIB)) {
  console.error(`[check-sync] ERROR: source dir not found: ${COMMON_LIB}`);
  process.exit(1);
}

const sourceFiles = fs.readdirSync(COMMON_LIB).filter(name => name.endsWith('.js'));
const failures = [];
let checked = 0;
let ignored = 0;
cloudFunctions().forEach(name => {
  const shared = path.join(CLOUD_ROOT, name, '_shared');
  // 只校验该函数**真正 require** 的模块（与 sync-common.js 同口径，见
  // cf-files.requiredSharedModules 的说明）。未被引用的旧副本不参与比对：
  // 否则改一个共享模块会报 25 条 DRIFT，其中 22 条是这个函数根本用不到的模块，
  // 把"同步失败"变成噪音，真问题反而被淹没。
  const needed = requiredSharedModules(name);
  sourceFiles.forEach(file => {
    // requiredSharedModules 解析不到任何 require 时（新增函数还没写 require）
    // 退回全量校验，避免把"漏写 require"误判成"没有依赖"。
    if (needed.size && !needed.has(file)) { ignored++; return; }
    checked++;
    const source = path.join(COMMON_LIB, file);
    const target = path.join(shared, file);
    if (!fs.existsSync(target)) {
      failures.push(`MISSING: cloudfunctions/${name}/_shared/${file}（该函数 require 了它但文件不存在，请跑 npm run sync）`);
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
console.log(`[check-sync] 已校验 ${checked} 个共享模块副本全部一致（按需跳过 ${ignored} 个未被引用的副本）`);
