// cf-literal-require-only.test.js
//
// 回归护栏：云函数目录里所有 require 必须是字符串字面量。
//
// 背景（2026-09 审计）：scripts/cf-files.js 的按需同步（npm run sync / --prune）只扫
// **字面量** require（含 common/lib 内部的传递闭包）。谁写出 require('./_shared/' + name)
// 这类动态拼接，扫描就看不见 → prune 会把运行时必需的 _shared 副本删掉 →
// 线上 Cannot find module（2026-09 已真实踩过一次，见 AGENTS.md「已知坑」）。
// 之前「全仓不存在动态 require」只是 cf-files.js 头部注释里的一句假设，本测试把它
// 升级为 CI 硬约束：新增动态 require 必须同时改 cf-files.js 的扫描逻辑并说明。
const assert = require('assert');
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..', '..', 'cloudfunctions');

function walk(dir) {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const full = path.join(dir, e.name);
    if (e.isDirectory()) {
      // _shared 是 sync 生成的副本（真源在函数本体与 common/lib），跳过
      if (e.name === '_shared' || e.name === 'node_modules') return [];
      return walk(full);
    }
    return e.name.endsWith('.js') ? [full] : [];
  });
}

const offenders = [];
for (const file of walk(ROOT)) {
  const src = fs.readFileSync(file, 'utf8')
    // 去 /* */ 块注释（naive：仓库内无块注释里嵌 '*/' 字面量的写法）
    .replace(/\/\*[\s\S]*?\*\//g, '');
  const re = /require\s*\(\s*([^)]+)\)/g;
  let m;
  while ((m = re.exec(src))) {
    const arg = m[1].trim();
    // 只放行 require('...') / require("...") 字面量
    if (!/^['"]/.test(arg)) {
      offenders.push(`${path.relative(ROOT, file)}: require(${arg.slice(0, 60)})`);
    }
  }
}

assert.deepStrictEqual(offenders, [],
  `云函数内出现非字面量 require（cf-files 按需同步扫不到，prune 会删掉运行时必需的 _shared 副本）：\n${offenders.join('\n')}`);
console.log('cf literal-require-only ok');
