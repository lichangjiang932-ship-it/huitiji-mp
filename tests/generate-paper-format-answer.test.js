// 回归：generatePaper 的 formatMultiAnswer —— 单题 aiAnswer 里若含「1. 2. 3.」多小题，
// PDF 答案区把子题拆换行；单答案/小数不动（防 3.14 误判）。
const assert = require('assert');
const path = require('path');
const Module = require('module');

// 屏蔽 wx-server-sdk（require 阶段会 init）
const orig = Module.prototype.require;
Module.prototype.require = function (id) {
  if (id === 'wx-server-sdk') {
    return {
      DYNAMIC_CURRENT_ENV: 'dynamic', init: () => {},
      database: () => ({ command: { in: () => ({}), lt: () => ({}), inc: () => ({}) }, serverDate: () => new Date() }),
      getWXContext: () => ({ OPENID: 'test' }),
      uploadFile: async () => ({ fileID: 'cloud://x' }),
      deleteFile: async () => ({}), downloadFile: async () => ({})
    };
  }
  return orig.apply(this, arguments);
};

const gp = require(path.join(__dirname, '..', 'cloudfunctions', 'generatePaper', 'index.js'));
Module.prototype.require = orig;

assert.strictEqual(typeof gp._formatMultiAnswer, 'function', '_formatMultiAnswer 应导出');

// 单答案不动
assert.strictEqual(gp._formatMultiAnswer('选 A'), '选 A');
assert.strictEqual(gp._formatMultiAnswer(''), '');
assert.strictEqual(gp._formatMultiAnswer(null), '');

// 小数不拆
assert.strictEqual(gp._formatMultiAnswer('约 3.14'), '约 3.14');

// 多小题拆换行（首题不前置换行）
{
  const r = gp._formatMultiAnswer('1. 甲 2. 乙 3. 丙');
  const lines = r.split('\n').map(x => x.trim()).filter(Boolean);
  assert.strictEqual(lines.length, 3, '应拆成 3 行');
  assert.ok(lines[0].startsWith('1.'));
  assert.ok(lines[1].startsWith('2.'));
  assert.ok(lines[2].startsWith('3.'));
}

// 乱编号（无 1 起头 / 不连续）不拆
assert.strictEqual(gp._formatMultiAnswer('参考 2. 和 5. 两节'), '参考 2. 和 5. 两节');

console.log('generate-paper formatMultiAnswer ok');
