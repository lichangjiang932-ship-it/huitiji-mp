// tests/cf-no-console.test.js · 守住云函数不再有裸 console.*
//
// eslint 对 cloudfunctions/** 的 no-console 规则是 off（见 .eslintrc.json overrides），
// 故用静态扫描补位：
//   - common/lib/log.js 是封装本身（带 eslint-disable）→ 白名单允许
//   - _shared/*.js 是 common/lib 的 sync 副本 → 不单独扫描，由 check-sync 保证与真源一致
//   - 其余文件（common/lib/*.js 除 log.js + 各云函数业务 .js）出现 console.* 即 fail
//
// 改用 require('./_shared/log') → Log.{info,warn,error}
const assert = require('assert');
const fs = require('fs');
const path = require('path');

function walk(dir, files = [], skipDirs = []) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) {
      if (skipDirs.includes(e.name)) continue;
      walk(p, files, skipDirs);
    } else if (e.name.endsWith('.js')) {
      files.push(p);
    }
  }
  return files;
}

function checkFile(f, root, offenders) {
  // 白名单：log.js 自身是封装
  if (f.endsWith(path.join('lib', 'log.js'))) return;
  const src = fs.readFileSync(f, 'utf8');
  const lines = src.split('\n');
  lines.forEach((line, i) => {
    if (/eslint-disable/.test(line)) return;
    // 去掉行注释
    const code = line.replace(/\/\/.*$/, '');
    // 去掉 'console' / "console" 字符串字面量内的命中
    const stripped = code.replace(/(['"])[^'"]*console[^'"]*\1/g, '');
    if (/\bconsole\.(log|warn|error|info|debug)\b/.test(stripped)) {
      offenders.push(`${path.relative(root, f)}:${i + 1}  ${line.trim()}`);
    }
  });
}

const root = path.join(__dirname, '../..', 'cloudfunctions');
const offenders = [];

// 1. common/lib 真源（排除 log.js）
const libDir = path.join(root, 'common', 'lib');
for (const f of walk(libDir)) checkFile(f, root, offenders);

// 2. 各云函数业务代码（排除 _shared/ 副本和 node_modules/）
const entries = fs.readdirSync(root, { withFileTypes: true });
for (const e of entries) {
  if (!e.isDirectory()) continue;
  if (e.name === 'common' || e.name === 'node_modules') continue;
  const fnDir = path.join(root, e.name);
  for (const f of walk(fnDir, [], ['_shared', 'node_modules'])) {
    checkFile(f, root, offenders);
  }
}

assert.strictEqual(offenders.length, 0,
  '云函数禁裸 console.*；改用 common/lib/log.js → require(\'./_shared/log\') 调用 Log.{info,warn,error}\n' +
  offenders.map(o => '  ' + o).join('\n'));
console.log('cf-no-console ok');
