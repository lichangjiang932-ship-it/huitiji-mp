// 约定检查 runner（npm run lint:conventions）
//
// 这里跑的是「纯源码字符串断言」类检查：readFileSync 源文件 + 正则/includes 断言，
// 用来锁住风格与架构约定（禁 console、路由单源、分包登记、文案不硬编码…）。
//
// 为什么从 tests/ 拆出来：这类检查**对行为零保护**，且重构一改就误报。
// 混在单测里会让「测试数」虚高（190 里 88 个是它们），掩盖真实行为覆盖率。
// 拆开后：npm test 只跑行为测试，约定检查走 npm run lint:conventions（CI 两个都跑）。
//
// 新增约定检查放这里；新增**行为**测试放 tests/ 根目录。
const { spawnSync } = require('child_process');
const fs = require('fs');
const path = require('path');

const dir = path.join(__dirname, 'conventions');
const files = fs.readdirSync(dir).filter(n => /\.test\.js$/.test(n)).sort();

const failed = [];
for (const file of files) {
  const r = spawnSync(process.execPath, [path.join(dir, file)], { stdio: 'inherit' });
  if (r.status !== 0) failed.push(file);
}

if (failed.length) {
  console.error(`Failed ${failed.length} convention check(s): ${failed.join(', ')}`);
  process.exit(1);
}
console.log(`All ${files.length} convention checks passed`);
