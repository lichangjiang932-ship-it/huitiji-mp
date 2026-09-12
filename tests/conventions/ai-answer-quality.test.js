// AI 判题质量与拍照解题入口视觉回归。
const assert = require('assert');
const fs = require('fs');
const path = require('path');

function read(p) {
  return fs.readFileSync(path.join(__dirname, '../..', p), 'utf8');
}

const ai = read('cloudfunctions/aiAnalyzeWrong/index.js');
const detailWxml = read('miniprogram/pages/detail/detail.wxml');
const cameraJs = read('miniprogram/pages/search-camera/search-camera.js');
const cameraWxml = read('miniprogram/pages/search-camera/search-camera.wxml');

// OCR 可能错字，不能再强迫视觉模型按错误 OCR 作答。
assert.ok(/OCR 印刷原文只用于辅助辨字/.test(ai), 'prompt 应把 OCR 定位为辅助文本');
assert.ok(/以清晰图片中的题干、符号、选项和图形标注为准/.test(ai),
  '图片与 OCR 冲突时应以清晰题图为准');
assert.ok(!/OCR 已去手写，识别题目以此为准/.test(ai),
  '不得把可能有误的 OCR 声明为绝对判题依据');

// 输出前必须做结果复核，避免算对过程却填错选项、漏单位或受手写答案诱导。
for (const rule of ['独立解题', '静默质量复核', '反代、估算、量纲', '选项字母与选项内容']) {
  assert.ok(ai.includes(rule), `AI prompt 应包含质量规则：${rule}`);
}

assert.ok(ai.includes('手写计算、涂改、圈画和答案必须忽略'),
  '视觉模型必须自行区分题面和手写过程');
assert.ok(!cameraJs.includes("C.call('eraseHandwriting'"),
  '拍照搜题不得自动调用去手写，仍只允许用户手动点击发起');
assert.ok(!detailWxml.includes('DeepSeek 多模态模型已完成读题与解答') &&
  !cameraWxml.includes('DeepSeek 多模态模型已完成读题与解答'),
  '答案区不应显示模型已完成状态文案');
// 2026-09：签名扩到 (answer, explain, r.questionCount, steps)，步骤归属到各题卡片
assert.ok(cameraJs.includes('buildAiBlocks(answer, explain, r.questionCount, steps)') &&
  cameraWxml.includes('wx:for="{{aiBlocks}}"'),
  '拍照搜题的多题答案必须按题号分块渲染');
assert.ok(/blk\.stepsHtml/.test(cameraWxml),
  '拍照搜题的步骤也要挂进各题卡片（不能全局堆在末尾对不上题）');

const solveWxml = read('miniprogram/pages/search-solve/search-solve.wxml');
const solveWxss = read('miniprogram/pages/search-solve/search-solve.wxss');
assert.ok(/aria-role="button"/.test(solveWxml), '拍照入口应有明确可访问按钮语义');
assert.ok(!/<view wx:else class="landing" bindtap=/.test(solveWxml),
  '不应点击引导页任意空白处都启动相机');
assert.ok(/#3ec28f/i.test(solveWxss), '拍照入口应沿用品牌绿');
assert.ok(!/#38a1ff|#2f8bf5/i.test(solveWxss), '拍照入口不应保留割裂的整屏亮蓝主题');

console.log('ai answer quality + search visual ok');
