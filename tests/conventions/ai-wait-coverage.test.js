// 批次3-P1-11 补齐：其余 AI 调用点等待体验的约定锁
//  - search-camera：分阶段文案（STAGE_TEXT 四阶段齐全，hooks.onStage 对象化调用）
//  - paper-analysis：AI 批改等待条（wxml 有 ai-wait 结构 + js 有 _startAiWait/_stopAiWait/onUnload 兜底）
//  - 不引入取消：search-camera / paper-analysis 均为一次性动作，不得出现「停止等待」入口
const assert = require('assert');
const fs = require('fs');
const path = require('path');

const root = path.join(__dirname, '..', '..');
const read = (p) => fs.readFileSync(path.join(root, p), 'utf8');

const cam = read('miniprogram/pages/search-camera/search-camera.js');
const pa = read('miniprogram/packageTool/paper-analysis/paper-analysis.js');
const paWxml = read('miniprogram/packageTool/paper-analysis/paper-analysis.wxml');
const paWxss = read('miniprogram/packageTool/paper-analysis/paper-analysis.wxss');

// search-camera：分阶段文案 + hooks 对象化
for (const stage of ['vision', 'solving', 'retrying', 'done']) {
  assert.ok(cam.includes(`${stage}:`), `STAGE_TEXT 应包含 ${stage} 阶段文案`);
}
assert.ok(/onStage:\s*\(stage\)\s*=>/.test(cam), 'search-camera 应以 hooks.onStage 对象形式接收阶段回调');
assert.ok(cam.includes('STAGE_TEXT.vision'), 'analyzing 初始文案应取 vision 阶段');

// paper-analysis：等待条三件套
assert.ok(pa.includes('_startAiWait') && pa.includes('_stopAiWait'), 'paper-analysis 应有等待条启停方法');
assert.ok(/onUnload\(\)\s*\{\s*this\._stopAiWait\(\)/.test(pa), 'onUnload 必须兜底关等待条清定时器');
assert.ok(pa.includes('正在识别试卷') && pa.includes('逐题批改'), '等待条必须有分阶段文案');
assert.ok(pa.includes('AI_WAIT_STAGES'), '阶段文案应由 AI_WAIT_STAGES 常量驱动');
for (const frag of ['ai-wait', 'aiWaiting.text', 'aiWaiting.percent', 'aria-live']) {
  assert.ok(paWxml.includes(frag), `wxml 应包含等待条结构: ${frag}`);
}
for (const cls of ['.ai-wait-text', '.ai-wait-track', '.ai-wait-fill', '.ai-wait-meta']) {
  assert.ok(paWxss.includes(cls), `wxss 应包含等待条样式: ${cls}`);
}

// 一次性动作不提供取消（取消语义模糊：按次付费/搜题同步调用不可中止）
assert.ok(!paWxml.includes('停止等待'), 'paper-analysis 是按次付费动作，不得出现取消入口');
assert.ok(!fs.readFileSync(path.join(root, 'miniprogram/pages/search-camera/search-camera.wxml'), 'utf8').includes('停止等待'),
  'search-camera 搜题不得出现取消入口');

// detail 主入口仍保留取消（免费动作，取消可重试且云端有退款兜底）
assert.ok(fs.readFileSync(path.join(root, 'miniprogram/pages/detail/detail.wxml'), 'utf8').includes('停止等待'),
  'detail 讲题保留「停止等待」入口');

console.log('ai-wait coverage conventions ok');
