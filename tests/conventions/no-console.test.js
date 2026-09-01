// tests/no-console.test.js · P3-2: 守住 miniprogram/ 不再有裸 console.*
//   - utils/log.js 内置 console（自身被 disable-comment 标注）允许
//   - 其他文件出现 console.* 即 fail，强制走 Log.{info,warn,error}
const assert = require('assert');
const fs = require('fs');
const path = require('path');

function walk(dir, files = []) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) walk(p, files);
    else if (e.name.endsWith('.js')) files.push(p);
  }
  return files;
}

const root = path.join(__dirname, '../..', 'miniprogram');
const offenders = [];
for (const f of walk(root)) {
  // 白名单：log.js 自身是封装
  if (f.endsWith(path.join('utils', 'log.js'))) continue;
  const src = fs.readFileSync(f, 'utf8');
  // 抹掉 eslint-disable 行 + 注释 + 字符串中的 console
  const lines = src.split('\n');
  lines.forEach((line, i) => {
    if (/eslint-disable/.test(line)) return;
    // 去掉行注释
    const code = line.replace(/\/\/.*$/, '');
    // 简单去掉 'console' / "console" 字符串字面量内的命中
    const stripped = code.replace(/(['"])[^'"]*console[^'"]*\1/g, '');
    if (/\bconsole\.(log|warn|error|info|debug)\b/.test(stripped)) {
      offenders.push(`${path.relative(root, f)}:${i + 1}  ${line.trim()}`);
    }
  });
}

assert.strictEqual(offenders.length, 0,
  'P3-2: miniprogram/ 禁裸 console.*；改用 utils/log.js → Log.{info,warn,error}\n' +
  offenders.map(o => '  ' + o).join('\n'));
console.log('no-console ok');
