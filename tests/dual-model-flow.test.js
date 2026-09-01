// 历史文件名保留；静态验证一次调用完成读图与解题，避免双请求回归。
const assert = require('assert');
const fs = require('fs');
const path = require('path');

const cloud = fs.readFileSync(path.join(__dirname, '../cloudfunctions/aiAnalyzeWrong/index.js'), 'utf8');
const frontend = [
  '../miniprogram/pages/detail/detail.js',
  '../miniprogram/pages/search-camera/search-camera.js'
].map(file => fs.readFileSync(path.join(__dirname, file), 'utf8')).join('\n');

assert.ok(/return callAIAndShape\(imgRes\.imgBuf, input, openid, deadlineAt, invocation\)/.test(cloud),
  '图片流程必须把同一截止时间和退款上下文传给唯一视觉解题调用');
assert.ok(/runImageAnalysis\(event, openid, deadlineAt, invocation\)/.test(cloud),
  '主入口必须通过总超时闸门调用图片讲题流程');
assert.ok(/model:\s*MODEL[\s\S]{0,300}image_url/.test(cloud) ||
  (cloud.includes('model: MODEL') && cloud.includes("type: 'image_url'")),
  '同一次模型请求必须包含固定模型和题图');
assert.ok(/pipelineVersion:\s*AI_PIPELINE_VERSION/.test(cloud));
assert.strictEqual((frontend.match(/C\.call\(['"]aiAnalyzeWrong['"]/g) || []).length >= 1, true);
assert.ok(!/needsSecondCheck|solveExtracted/.test(frontend), '前端不得触发第二次模型调用');
console.log('single vision flow ok');
