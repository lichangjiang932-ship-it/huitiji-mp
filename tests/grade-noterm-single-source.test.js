// audit-67 H16: 守卫 NO_TERM_GRADES 单一真源
// 前端只允许 miniprogram/utils/grade.js 一处定义 `NO_TERM_GRADES = new Set([...])`；
// 其他文件（如 utils/constants.js / components/subject-picker/index.js）必须从 grade.js
// 引入/re-export，不得就地重定义，否则历史教训会复现：两份名单漂移导致大学年级
// 在某些入口"还需要选学期"。
//
// 云函数侧（cloudfunctions/**/_shared/grade.js）允许重复定义，理由：每个云函数
// 是独立 deploy 单元，无法跨目录 require，靠 sync 脚本同步——那是另一类一致性问题
// （已有 sync-common-targets 测试守），不在本测试范围内。
const assert = require('assert');
const fs = require('fs');
const path = require('path');

const mp = path.join(__dirname, '..', 'miniprogram');

function walk(dir, out = []) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) walk(p, out);
    else if (e.name.endsWith('.js')) out.push(p);
  }
  return out;
}

// 任何 `(const|let|var)\s+NO_TERM_GRADES\s*=\s*new\s+Set\(` 都算"重定义真源"。
// 解构形式 `const { NO_TERM_GRADES } = require(...)` 不算（那是 re-import）。
const reDefine = /\b(?:const|let|var)\s+NO_TERM_GRADES\s*=\s*new\s+Set\s*\(/;

const offenders = [];
for (const f of walk(mp)) {
  const rel = path.relative(mp, f);
  const src = fs.readFileSync(f, 'utf8');
  if (reDefine.test(src)) offenders.push(rel);
}

const expected = [path.join('utils', 'grade.js')];
assert.deepStrictEqual(
  offenders.sort(),
  expected.sort(),
  'NO_TERM_GRADES 真源应只在 miniprogram/utils/grade.js 定义；其他文件请 require 它。\n' +
  '实际命中: ' + offenders.join(', ')
);

// 反向断言：constants.js 应再导出 NO_TERM_GRADES，确保旧调用方 require('./constants')
// 仍能拿到（subject-picker 等历史用法不破坏）
const C = require('../miniprogram/utils/constants.js');
const G = require('../miniprogram/utils/grade.js');
assert.ok(C.NO_TERM_GRADES instanceof Set, 'constants.js 应仍导出 NO_TERM_GRADES');
assert.strictEqual(C.NO_TERM_GRADES, G.NO_TERM_GRADES,
  'constants.NO_TERM_GRADES 应是 grade.NO_TERM_GRADES 的同一引用（re-export 而非复制）');

console.log('grade-noterm-single-source ok');
