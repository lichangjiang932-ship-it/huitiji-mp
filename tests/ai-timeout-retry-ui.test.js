// 前端用同一 Vision 模型分两次同步调用，读图与解题各自获得独立时间窗口。
const assert = require('assert');
const fs = require('fs');
const path = require('path');

const root = path.join(__dirname, '..');
const detail = fs.readFileSync(path.join(root, 'miniprogram/pages/detail/detail.js'), 'utf8');
const search = fs.readFileSync(path.join(root, 'miniprogram/pages/search-camera/search-camera.js'), 'utf8');

const helper = fs.readFileSync(path.join(root, 'miniprogram/utils/ai-solve.js'), 'utf8');
[detail, search].forEach((source) => {
  assert.ok(source.includes('AISolve.analyze(C,'), '答题入口必须使用统一两段式助手');
});
assert.ok(helper.includes("op: 'visionExtract'") && helper.includes("op: 'solveExtracted'"));
assert.ok(!helper.includes('pollSolve'), '同步两段式不得依赖异步轮询');
assert.ok(helper.includes("solved.code === 'ai_timeout'") && helper.includes("onStage('retrying')"),
  '思考阶段超时后必须复用同一 jobId 自动重试一次');
assert.ok(helper.includes("retryMode: 'compact'"),
  '第二次求解必须切换为仍保留思考模式的低延迟档');
assert.strictEqual((helper.match(/op: 'visionExtract'/g) || []).length, 1,
  '自动重试不得重新读图或重复扣额度');

console.log('AI split Vision UI ok');
