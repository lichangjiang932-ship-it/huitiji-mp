// tests/question-type-user-set.test.js · 用户手改题型保护 + updateWrong 白名单
const assert = require('assert');
const Module = require('module');

const orig = Module.prototype.require;
Module.prototype.require = function (id) {
  if (id === 'wx-server-sdk') {
    return {
      DYNAMIC_CURRENT_ENV: 'dynamic',
      init: () => {},
      database: () => ({ command: { in: () => ({}), inc: () => ({}) }, serverDate: () => new Date() }),
      getWXContext: () => ({ OPENID: 'test' })
    };
  }
  return orig.apply(this, arguments);
};

const path = require('path');
const uw = require(path.join(__dirname, '..', 'cloudfunctions', 'updateWrong', 'index.js'));

Module.prototype.require = orig;

// updateWrong 应该接受 questionType 和 questionTypeUserSet
const exp = uw._cleanField;
if (exp) {
  // questionType cleanString(20)
  const qt = exp('questionType', '单选');
  assert.ok(typeof qt === 'string' && qt.includes('单选'), 'questionType 应返字符串');
  // 超长被截断
  const long = exp('questionType', 'x'.repeat(50));
  assert.ok(long.length <= 20, 'questionType 被截断到 20');
  // questionTypeUserSet 强转 bool
  assert.strictEqual(exp('questionTypeUserSet', true), true);
  assert.strictEqual(exp('questionTypeUserSet', 'x'), true);
  assert.strictEqual(exp('questionTypeUserSet', ''), false);
  assert.strictEqual(exp('questionTypeUserSet', 0), false);
}
assert.ok(uw._ALLOWED && uw._ALLOWED.includes('questionType'));
assert.ok(uw._ALLOWED.includes('questionTypeUserSet'));

// === 模拟 detail.js 的覆盖保护逻辑 ===
function shouldWriteQuestionType(aiResult, item) {
  return !!(aiResult.questionType && !(item && item.questionTypeUserSet));
}
assert.strictEqual(shouldWriteQuestionType({ questionType: '单选' }, { questionTypeUserSet: false }), true, '首次 AI 应写');
assert.strictEqual(shouldWriteQuestionType({ questionType: '单选' }, { questionTypeUserSet: true }), false, 'userSet=true 阻止覆盖');
assert.strictEqual(shouldWriteQuestionType({ questionType: '' }, { questionTypeUserSet: false }), false, 'AI 空不写');
assert.strictEqual(shouldWriteQuestionType({}, {}), false);
assert.strictEqual(shouldWriteQuestionType({ questionType: '单选' }, null), true, 'item 缺失视作未 userSet');

console.log('question-type user-set ok');
