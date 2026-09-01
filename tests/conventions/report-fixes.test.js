// 回归：举报页三处修复
//  ① delImg：data-i 经 WXML→JS 常变字符串，需 Number() 后按下标比较，否则删图永远失败
//  ② 提交前 desc 过 secCheck 内容安全边界（运营后台会查看/流转这些 UGC）
//  ③ payload 带 envType/version 排障字段；app.js 离线重传也写回
const assert = require('assert');
const fs = require('fs');
const path = require('path');
function read(p) { return fs.readFileSync(path.join(__dirname, '../..', p), 'utf8'); }

const rep = read('miniprogram/packageHelp/report/report.js');

// ① delImg 数字化 + 下标守卫
assert.ok(/const i = Number\(e\.currentTarget\.dataset\.i\)/.test(rep),
  'delImg 应 Number(dataset.i) 再比较下标');
assert.ok(/delImg[\s\S]{0,200}Number\.isInteger\(i\)/.test(rep),
  'delImg 应 guard Number.isInteger(i)');

// ② secCheck 内容安全边界
assert.ok(/C\.call\('secCheck', \{ type: 'text', value: payload\.desc \}\)/.test(rep),
  '提交前应对 desc 调 secCheck（服务端 msgSecCheck）');
assert.ok(/sec\.ok && sec\.safe === false/.test(rep),
  '命中违规(safe===false)应拦下提交');

// ③ 排障字段 envType/version
assert.ok(/envType: gd\.envType/.test(rep) && /version: gd\.version/.test(rep),
  'report payload 应带 envType/version 排障字段');
const app = read('miniprogram/app.js');
assert.ok(/envType: item\.envType/.test(app) && /version: item\.version/.test(app),
  'app.js 离线重传 reports 应写回 envType/version');

console.log('report-fixes ok');
