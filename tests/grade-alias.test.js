const assert = require('assert');
const G = require('../miniprogram/utils/grade.js');

// 初一/二/三 → 七/八/九年级
assert.strictEqual(G.normalizeGrade('初一上学期'), '七年级上');
assert.strictEqual(G.normalizeGrade('初二下'), '八年级下');
assert.strictEqual(G.normalizeGrade('初三'), '九年级');
assert.strictEqual(G.gradeStem('初一上'), '七年级');
assert.deepStrictEqual(G.normalizeGradeMeta('初一', '上学期'), {
  grade: '七年级上', gradeBase: '七年级', term: '上学期'
});
console.log('grade alias ok');
