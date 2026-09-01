// tests/question-split-sync.test.js
// 守护拆题函数共享模块的字节级一致性：
//   cloudfunctions/common/lib/question-split.js（单一真源，sync 到 _shared/）
//   miniprogram/packageTool/print/question-split.js（手动复制，随 print 分包就近存放）
// 两份必须字节一致。改 common/lib 后跑 npm run sync + 手动复制到 packageTool/print/。
const fs = require('fs');
const path = require('path');
const assert = require('assert');

const cfSrc = fs.readFileSync(
  path.join(__dirname, '../..', 'cloudfunctions', 'common', 'lib', 'question-split.js'), 'utf8'
);
const mpSrc = fs.readFileSync(
  path.join(__dirname, '../..', 'miniprogram', 'packageTool', 'print', 'question-split.js'), 'utf8'
);

assert.strictEqual(cfSrc, mpSrc,
  'cloudfunctions/common/lib/question-split.js 与 miniprogram/packageTool/print/question-split.js 必须字节一致。\n' +
  '修改 common/lib/question-split.js 后：\n' +
  '  1. npm run sync（分发到云函数 _shared/）\n' +
  '  2. 手动复制到 miniprogram/packageTool/print/question-split.js\n' +
  '  3. npm test'
);

// 验证导出的 4 个函数都存在
const mod = require(path.join(__dirname, '../..', 'miniprogram', 'packageTool', 'print', 'question-split.js'));
assert.strictEqual(typeof mod.stripStudentWork, 'function', 'stripStudentWork 应导出');
assert.strictEqual(typeof mod.scanQuestionMarkers, 'function', 'scanQuestionMarkers 应导出');
assert.strictEqual(typeof mod.sliceByMarkers, 'function', 'sliceByMarkers 应导出');
assert.strictEqual(typeof mod.splitInlineNumbered, 'function', 'splitInlineNumbered 应导出');

// 快速功能验证
assert.strictEqual(mod.stripStudentWork('题干\n你的解题过程: 答案'), '题干', 'stripStudentWork 截断学生作答');
const marks = mod.scanQuestionMarkers('【1】题一 【2】题二');
assert.strictEqual(marks.length, 2, 'scanQuestionMarkers 找到 2 个方括号标记');
const segs = mod.sliceByMarkers('【1】题一 【2】题二', marks);
assert.strictEqual(segs.length, 2, 'sliceByMarkers 切成 2 段');
assert.strictEqual(segs[0].text, '题一', '第 1 段文本');
const ans = mod.splitInlineNumbered('1. D 2. C 3. B');
assert.strictEqual(ans.length, 3, 'splitInlineNumbered 拆 3 段答案');

console.log('question-split sync (common/lib === miniprogram/utils) ok');
