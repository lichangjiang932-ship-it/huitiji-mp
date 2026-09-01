// 历史文件名保留；当前契约为单一 DeepSeek Vision 模型。
const assert = require('assert');
const fs = require('fs');
const path = require('path');

function read(rel) {
  return fs.readFileSync(path.join(__dirname, '..', rel), 'utf8');
}

const cloud = read('cloudfunctions/aiAnalyzeWrong/index.js');
const frontend = read('miniprogram/pages/detail/detail.js') + '\n' +
  read('miniprogram/pages/search-camera/search-camera.js');
const helper = read('miniprogram/utils/ai-solve.js');
assert.ok(cloud.includes("REQUIRED_DEEPSEEK_MODEL = 'deepseek-v4-flash-vision-exp'"));
assert.ok(cloud.includes("modelAgreement: 'single'"));
assert.ok(cloud.includes("needsSecondCheck: false"));
assert.ok(cloud.includes("event.op === 'solveExtracted'"), '必须开放第二段同步解题接口');
assert.ok(frontend.includes('utils/ai-solve.js') && frontend.includes('AISolve.'),
  '答题入口必须使用统一两段式助手');
assert.ok(helper.includes("op: 'visionExtract'") && helper.includes("op: 'solveExtracted'"));
assert.ok(!/MIMO|MiMo|XIAOMI/.test(cloud), '图片讲题不得再包含小米模型逻辑');
// 批次3-P1-11：静态 showLoading 升级为等待遮罩（阶段文案在 AI_WAIT_STAGES，detail.js 驱动）
assert.ok(frontend.includes('aiWaiting') && frontend.includes('正在识别题面 (1/2)…'),
  'AI 讲题等待遮罩必须有阶段文案');
console.log('split same-model DeepSeek vision pipeline ok');
