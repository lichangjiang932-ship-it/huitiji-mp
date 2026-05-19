
const assert = require('assert');
const G = require('../miniprogram/utils/grade.js');

const gaoYi = '\u9ad8\u4e00';
const shangXueQi = '\u4e0a\u5b66\u671f';
const xiaXueQi = '\u4e0b\u5b66\u671f';
const shang = '\u4e0a';
const xia = '\u4e0b';
const daEr = '\u5927\u4e8c';
const anyGrade = '\u4e0d\u9650\u5e74\u7ea7';

assert.strictEqual(G.normalizeGrade(gaoYi + shangXueQi), gaoYi + shang);
assert.strictEqual(G.normalizeGrade(gaoYi + ' ' + shangXueQi), gaoYi + shang);
assert.strictEqual(G.normalizeGrade(anyGrade), '');
assert.strictEqual(G.gradeStem(gaoYi + shangXueQi), gaoYi);

assert.strictEqual(typeof G.normalizeGradeMeta, 'function', 'normalizeGradeMeta should be exported');
assert.deepStrictEqual(G.normalizeGradeMeta(gaoYi, shangXueQi), {
  grade: gaoYi + shang,
  gradeBase: gaoYi,
  term: shangXueQi
});
assert.deepStrictEqual(G.normalizeGradeMeta(daEr, shangXueQi), {
  grade: daEr,
  gradeBase: daEr,
  term: ''
});
assert.deepStrictEqual(G.normalizeGradeMeta(gaoYi + xia, ''), {
  grade: gaoYi + xia,
  gradeBase: gaoYi,
  term: xiaXueQi
});
console.log('grade ok');
