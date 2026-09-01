const assert = require('assert');
const fs = require('fs');
const path = require('path');

const src = fs.readFileSync(path.join(__dirname, '../..', 'cloudfunctions', 'aiAnalyzeWrong', 'index.js'), 'utf8');
const frontend = [
  path.join(__dirname, '../..', 'miniprogram', 'pages', 'detail', 'detail.js'),
  path.join(__dirname, '../..', 'miniprogram', 'pages', 'search-camera', 'search-camera.js')
].map(file => fs.readFileSync(file, 'utf8')).join('\n');
const helper = fs.readFileSync(
  path.join(__dirname, '../..', 'miniprogram', 'utils', 'ai-solve.js'), 'utf8');

function numberConstant(name) {
  const match = src.match(new RegExp(`const ${name}\\s*=\\s*([\\d_]+)`));
  assert.ok(match, `${name} 常量未定义`);
  return Number(match[1].replace(/_/g, ''));
}

const fetchMs = numberConstant('AI_FETCH_TIMEOUT_MS');
const totalMs = numberConstant('AI_SYNC_BUDGET_MS');
const solverFetchMs = numberConstant('SOLVER_FETCH_TIMEOUT_MS');
const solverTotalMs = numberConstant('SOLVER_SYNC_BUDGET_MS');
assert.ok(fetchMs <= 40_000, '视觉模型请求必须在 40s 内主动结束');
assert.ok(totalMs <= 50_000, '整次调用必须在 50s 内强制收口');
assert.ok(totalMs - fetchMs >= 8_000, '模型截止后必须预留安全检查和返回时间');
assert.ok(solverFetchMs <= 54_000 && solverTotalMs <= 57_000,
  '思考解题必须在平台 60s 硬上限前主动收口');
assert.ok(solverTotalMs - solverFetchMs >= 3_000,
  '思考解题后必须预留状态恢复和返回时间');
assert.ok(/runImageAnalysis\(event, openid, deadlineAt, invocation\)/.test(src),
  '整个图片讲题流程必须受总截止时间保护');
assert.ok(/refundSyncInvocation\(invocation\)/.test(src),
  '总超时必须通过幂等调用退款');
assert.ok(src.includes("deepseek-v4-flash-vision-exp"), '必须固定使用指定 Vision 模型');
assert.ok(/pipelineVersion:\s*AI_PIPELINE_VERSION/.test(src), '返回值必须携带流水线版本');
assert.ok(/userParts\.push\(imageUrlContentBlock\(/.test(src),
  '题图必须按 DeepSeek 官方 image_url 结构直接发送给视觉模型');
assert.ok(/AISolve\.analyze\(C,/.test(frontend), '图片入口必须使用统一两段式助手');
assert.ok(helper.includes("op: 'visionExtract'") && helper.includes("op: 'solveExtracted'"),
  '两段式助手必须先读图再同步解题');
assert.ok(src.includes("compactRetry ? 'low' : 'high'") && src.includes('RETRY_SOLVER_MAX_TOKENS'),
  '首次必须高强度思考，超时重试必须保留思考模式并切换低延迟档');
assert.ok(!helper.includes('pollSolve'), '不得依赖异步 worker 或轮询');
assert.ok(/async function callAIAndShape\(imgBuf, input, openid, deadlineAt, invocation\)/.test(src),
  '主路径必须接收从 main 开始计算的绝对截止时间');
assert.ok(/Math\.max\(1, deadlineAt - Date\.now\(\)\)/.test(src),
  '总闸门必须使用函数入口的绝对截止时间，不能在前置检查后重新计时');
assert.ok(/callJsonModel\(AI_CONFIG, payload, deadlineAt\)/.test(src),
  '主路径重试必须共享绝对截止时间，不能累计多个完整超时窗口');
assert.ok(!/callChatCompletions\(payload\)/.test(src),
  '主路径不得绕过统一截止控制直接调用上游');

console.log('ai single vision deadline ok');
