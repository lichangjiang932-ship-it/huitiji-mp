#!/usr/bin/env node
// scripts/sync-common.js · 把 common/lib 按需同步到各云函数的 _shared/
//
// 用法：
//   node scripts/sync-common.js            # 只补齐/更新「该函数真正 require 的模块」
//   node scripts/sync-common.js --prune    # 额外删掉 _shared 里**未被任何函数 require** 的陈旧副本
//
// 为什么按需：原实现把 common/lib 全量复制给每个函数 —— 24×25 ≈ 600 份，
// 而实际依赖只有 117 条。多余副本会参与 check-sync 比对，改一个共享模块就报一片无关 DRIFT，
// 把真问题淹没（详见 cf-files.requiredSharedModules）。
//
// --prune 的安全性：依赖是从函数目录下**所有 .js** 里扫 `require('.../_shared/x')` 得到的，
// 且全仓已确认不存在动态 require（模板串/变量拼接）——所以「没被扫到 = 真没用到」。
// 默认不删（显式选项），因为删文件是破坏性动作，与仓库 init-db --prune 同一惯例。
'use strict';

const fs = require('fs');
const path = require('path');
const { CLOUD_ROOT, COMMON_LIB, cloudFunctions, requiredSharedModules } = require('./cf-files');

const PRUNE = process.argv.includes('--prune') || process.env.PRUNE === '1';

if (!fs.existsSync(COMMON_LIB)) {
  throw new Error(`source dir not found: ${COMMON_LIB}`);
}

const sourceFiles = fs.readdirSync(COMMON_LIB).filter(name => name.endsWith('.js'));
const targets = cloudFunctions();
const failed = [];
let copied = 0;
let skipped = 0;
let pruned = 0;
targets.forEach(name => {
  const shared = path.join(CLOUD_ROOT, name, '_shared');
  // 只复制该函数**真正 require** 的模块（见 cf-files.requiredSharedModules 的说明）。
  const needed = requiredSharedModules(name);
  fs.mkdirSync(shared, { recursive: true });
  sourceFiles.forEach(file => {
    if (needed.size && !needed.has(file)) { skipped++; return; }
    const from = path.join(COMMON_LIB, file);
    const to = path.join(shared, file);
    if (fs.existsSync(to) && fs.readFileSync(from).equals(fs.readFileSync(to))) return;
    try {
      fs.writeFileSync(to, fs.readFileSync(from));
      copied++;
    } catch (e) {
      // 关键：单个文件失败**不能中断整轮同步**。原实现一处 EPERM 就 throw，
      // 后面的云函数静默拿不到新代码，而运维只看到一条报错——很容易误判「已同步」。
      // 这里收集全部失败，最后一次性报出并 exit 1，让 CI/人立刻看到有哪些没同步上。
      failed.push(`${name}/_shared/${file}: ${e.code || e.message}`);
    }
  });
  if (!PRUNE || !needed.size) return;
  // 删掉 _shared 里不再被引用的陈旧副本（含 common/lib 已删除的模块残留）
  let entries;
  try { entries = fs.readdirSync(shared); } catch (_) { return; }
  entries.forEach((f) => {
    if (!f.endsWith('.js') || needed.has(f)) return;
    try {
      fs.unlinkSync(path.join(shared, f));
      pruned++;
    } catch (e) {
      failed.push(`${name}/_shared/${f} (prune): ${e.code || e.message}`);
    }
  });
});

if (failed.length) {
  console.error(`✗ 共享模块同步失败：${failed.length} 个文件操作失败（另有 ${copied} 个已写、${skipped} 个按需跳过${PRUNE ? `、${pruned} 个已清理` : ''}）`);
  failed.forEach(f => console.error(`   - ${f}`));
  console.error('  （多为文件被占用 / 沙箱或杀软拦截；处理后可重跑 npm run sync）');
  process.exit(1);
}
console.log(`synced common/lib → ${targets.length} cloud function(s)（写入 ${copied} 个，按需跳过 ${skipped} 个${PRUNE ? `，清理陈旧副本 ${pruned} 个` : ''}）`);
if (!PRUNE && skipped) {
  console.log('  提示：_shared 里存在未被引用的旧副本，可用 `npm run sync -- --prune` 清理');
}
