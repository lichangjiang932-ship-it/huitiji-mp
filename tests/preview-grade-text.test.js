// tests/preview-grade-text.test.js · Batch B1
// preview helpers/grade-text.js 纯函数测试。

const assert = require('assert');
const path = require('path');
const gt = require(path.join(__dirname, '..', 'miniprogram', 'pages', 'preview', 'helpers', 'grade-text.js'));

// parseGradeFreeText
(function parseGradeFreeText() {
  assert.deepStrictEqual(gt.parseGradeFreeText('七年级 上学期'), { grade: '七年级', term: '上学期' });
  assert.deepStrictEqual(gt.parseGradeFreeText('大二'), { grade: '大二', term: '' });
  assert.deepStrictEqual(gt.parseGradeFreeText('不限年级'), { grade: '', term: '' });
  assert.deepStrictEqual(gt.parseGradeFreeText('全部'), { grade: '', term: '' });
  assert.deepStrictEqual(gt.parseGradeFreeText(''), { grade: '', term: '' });
  assert.deepStrictEqual(gt.parseGradeFreeText(null), { grade: '', term: '' });
  // 多空格归一
  assert.deepStrictEqual(gt.parseGradeFreeText('七年级  上学期'), { grade: '七年级', term: '上学期' });
  // 三段：第三段丢
  assert.deepStrictEqual(gt.parseGradeFreeText('七年级 上学期 周一'), { grade: '七年级', term: '上学期' });
})();

// defaultBookName 拼接
(function defaultBookName() {
  assert.strictEqual(gt.defaultBookName('数学', '七年级'), '数学七年级错题试卷');
  assert.strictEqual(gt.defaultBookName('', ''), '错题试卷');
  assert.strictEqual(gt.defaultBookName('物理', null), '物理错题试卷');
})();

// pagedTitle 跨页编号
(function pagedTitle() {
  assert.strictEqual(gt.pagedTitle('', 0, 5), '');
  assert.strictEqual(gt.pagedTitle('三角函数', 0, 1), '三角函数', 'total<=1 不加编号');
  assert.strictEqual(gt.pagedTitle('三角函数', 2, 5), '三角函数(3/5)');
  assert.strictEqual(gt.pagedTitle('三角函数', 0, 5), '三角函数(1/5)');
})();

console.log('preview-grade-text ok');
