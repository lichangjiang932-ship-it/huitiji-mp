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

// 某云函数**实际需要哪些 common/lib 模块**（传递闭包）。
//
// 为什么要这个：sync 原先把 common/lib 下**全部**模块复制给**每个**函数，于是
// 24 个模块 × 25 个函数 ≈ 600 份副本，而真实依赖只有一百多条 —— 纯粹是体积与噪音，
// 更糟的是它们会参与 check-sync 比对：只要改一个共享模块，25 份（含未被引用的 22 份）
// 全都报 DRIFT，运维必须把无关函数的副本也刷一遍，很容易漏、也很容易被误判成"同步失败"。
//
// ⚠️ 必须是**传递闭包**，不能只看函数源码里的字面量路径。
// 踩过的坑（2026-09）：共享模块之间用**相对 require**（`quota.js` 里写的是
// `require('./error-log')`，不是 `require('./_shared/error-log')`）。只扫
// `.../_shared/x` 会把 error-log / log / day-key 这类二级依赖当成"没用到"删掉，
// 结果线上 `Cannot find module './error-log'` —— 按需同步反而制造了崩溃。
//
// 算法：
//   1. 扫函数目录下所有 .js，取 `require('.../_shared/<name>')` 得到**直接**依赖；
//   2. 对每个直接依赖，读 common/lib/<name>.js，取其中 `require('./<dep>')`
//      得到**二级**依赖，BFS 直到收敛。
// 返回 Set<模块文件名，含 .js>。
function requiredSharedModules(fnName) {
  const dir = path.join(CLOUD_ROOT, fnName);
  const files = jsFiles(dir, new Set(['_shared', 'node_modules']));
  const needed = new Set();

  // ① 直接依赖：兼容 './_shared/x' 与 '../_shared/x'（拆出去的同目录模块可能用后者）
  const directRe = /require\(\s*['"][^'"]*_shared\/([A-Za-z0-9_.-]+)['"]\s*\)/g;
  const queue = [];
  files.forEach((file) => {
    let src;
    try { src = fs.readFileSync(file, 'utf8'); } catch (_) { return; }
    let m;
    while ((m = directRe.exec(src)) !== null) {
      const name = path.basename(m[1]) + '.js';
      if (!needed.has(name)) { needed.add(name); queue.push(name); }
    }
  });

  // ② 传递依赖：共享模块内部的相对 require（'./error-log' → error-log.js）
  while (queue.length) {
    const name = queue.shift();
    const from = path.join(COMMON_LIB, name);
    let src;
    try { src = fs.readFileSync(from, 'utf8'); } catch (_) { continue; }
    const depRe = /require\(\s*['"]\.\/([A-Za-z0-9_.-]+)['"]\s*\)/g;
    let m;
    while ((m = depRe.exec(src)) !== null) {
      const dep = path.basename(m[1]) + '.js';
      if (needed.has(dep)) continue;
      // 只收 common/lib 里真实存在的模块；'./index' 之类跨目录引用不算共享模块
      if (!fs.existsSync(path.join(COMMON_LIB, dep))) continue;
      needed.add(dep);
      queue.push(dep);
    }
  }
  return needed;
}

module.exports = {
  ROOT, CLOUD_ROOT, COMMON_LIB, DISABLED_CLOUD_FUNCTIONS,
  cloudFunctions, jsFiles, requiredSharedModules
};
