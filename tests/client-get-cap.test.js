// 防回归：微信小程序端 wx.cloud.database() 单次 .get() 最多返回 20 条。
// 需要"全部"数据的列表 / 统计查询必须走 utils/cloud.js 的 getAll 分页拉取；
// 直接 .limit(N>20).get() 会被平台悄悄截断到 20 条，导致计数偏小、列表 / 筛选项不全。
// 历史教训：首页"待复习"数、详情页上/下一题、知识点筛选、学科列表、消息、错题本弹层
//          都曾因 .limit(50/200/500).get() 实际只拿到 20 条而出错。
const assert = require('assert');
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const MP = path.join(ROOT, 'miniprogram');

function walk(dir, acc) {
  for (const name of fs.readdirSync(dir)) {
    if (name === 'miniprogram_npm' || name === 'node_modules') continue;
    const full = path.join(dir, name);
    if (fs.statSync(full).isDirectory()) walk(full, acc);
    else if (name.endsWith('.js')) acc.push(full);
  }
}

const files = [];
walk(MP, files);

// 去掉注释再扫描，避免本测试 / 业务代码里"说明性注释"中出现的示例写法被误判。
function stripComments(src) {
  return src
    .replace(/\/\*[\s\S]*?\*\//g, '')   // 块注释
    .replace(/^\s*\/\/.*$/gm, '');      // 整行行注释（不动字符串里的 'cloud://' 这类 //）
}

// 1) 全量扫描：禁止 .limit(<字面量 N>20>).get()
const offenders = [];
const re = /\.limit\(\s*(\d+)\s*\)\s*\.get\(\s*\)/g;
for (const f of files) {
  const src = stripComments(fs.readFileSync(f, 'utf8'));
  let m;
  while ((m = re.exec(src))) {
    if (Number(m[1]) > 20) offenders.push(`${path.relative(ROOT, f)} → .limit(${m[1]}).get()`);
  }
}
assert.deepStrictEqual(
  offenders, [],
  '小程序端 .get() 单次上限 20，以下查询应改用 C.getAll 分页：\n' + offenders.join('\n')
);

// 2) 回归锁：曾被 20 条截断的关键页面必须使用 getAll 分页
const mustUseGetAll = [
  'miniprogram/pages/home/home.js',
  'miniprogram/pages/detail/detail.js',
  'miniprogram/pages/wrong/wrong.js',
  'miniprogram/packageTool/subject-list/subject-list.js',
  'miniprogram/packageMore/messages/messages.js',
  'miniprogram/pages/book/book.js',
  'miniprogram/packageMore/newbook/newbook.js',
];
for (const rel of mustUseGetAll) {
  const src = fs.readFileSync(path.join(ROOT, rel), 'utf8');
  assert.ok(/\bgetAll\(/.test(src), `${rel} 应使用 C.getAll 分页拉取全部数据`);
}

console.log('client get-cap (.get() 20 条上限防回归) ok');
