// tests/generate-paper-strip-student-work.test.js
// 组卷题干只留题目：早期 AI 提取无禁令，把学生手写解答也并入了 ocrText
// （视觉模型可能标注「你的解题过程(部分识别)」），组卷复习会把答案直接印给学生。
// generatePaper.stripStudentWork 命中明确的「学生作答」起始标记 → 截断其后全部；标记保守，不误删正文。
const assert = require('assert');
const Module = require('module');

// 与其他云函数测试一致：mock wx-server-sdk，让 generatePaper/index.js 可被直接 require
const orig = Module.prototype.require;
Module.prototype.require = function (id) {
  if (id === 'wx-server-sdk') {
    return {
      DYNAMIC_CURRENT_ENV: 'dynamic',
      init: () => {},
      database: () => ({ command: { in: () => ({}), lt: () => ({}), inc: () => ({}) }, serverDate: () => new Date() }),
      getWXContext: () => ({ OPENID: 'test' }),
      uploadFile: async () => ({ fileID: 'cloud://x' }),
      getTempFileURL: async () => ({ fileList: [] }),
      deleteFile: async () => ({})
    };
  }
  return orig.apply(this, arguments);
};

const path = require('path');
const gp = require(path.join(__dirname, '..', 'cloudfunctions', 'generatePaper', 'index.js'));
Module.prototype.require = orig;

const strip = gp._stripStudentWork;

// 1) 命中「你的解题过程(部分识别)」→ 截掉其后整段学生解答，只留题干
assert.strictEqual(
  strip('如图，正方形ABCD中…(3)用等式表示线段HQ、MN之间的数量关系，并证明你的结论。\n你的解题过程(部分识别):\n(1) MN = 2HQ\n延长BP交CD于点Q，连接QP、QC…所以MN=2HQ'),
  '如图，正方形ABCD中…(3)用等式表示线段HQ、MN之间的数量关系，并证明你的结论。',
  '应剔除「你的解题过程(部分识别)」及其后的学生解答'
);

// 2) 「我的解答 / 学生解答」等变体同样截断
assert.strictEqual(strip('解方程 x^2-2x+m=0。\n我的解答：m≤1'), '解方程 x^2-2x+m=0。', '「我的解答」块应剔除');
assert.strictEqual(strip('题干……\n学生解题：跳过'), '题干……', '「学生解题」块应剔除');

// 3) 干净题干不得被误删（含「解方程/解集/解答题」等正常字样）
assert.strictEqual(strip('解方程：2x+1=5，并写出解集。'), '解方程：2x+1=5，并写出解集。', '干净题干（解方程/解集）不得误删');
assert.strictEqual(strip('下列解答题中，正确的一项是（  ）'), '下列解答题中，正确的一项是（  ）', '「解答题」三字不应被当学生作答');

// 4) 边界安全
assert.strictEqual(strip(''), '', '空串安全');
assert.strictEqual(strip(null), '', 'null 安全');
assert.strictEqual(strip(undefined), '', 'undefined 安全');
// 整段都是学生作答（无题干，标记在最前）→ 保留原文，不返回空串（交给上层「未提取题文」兜底更稳）
assert.strictEqual(strip('你的解题过程：略'), '你的解题过程：略', '标记在开头(i=0) → 不截成空串');

console.log('generatePaper stripStudentWork ok');
