// 回归：本轮三处修复
//  #1 AI 多题识别改用后端权威 questionCount —— 修「一道题(含多个证明步骤/小问)被拆成多题」
//  #3 prompt 要求每题写解题过程，不只给最终答案
//  #2 首页「待复习」横幅可点 × 关闭
const assert = require('assert');
const fs = require('fs');
const path = require('path');
function read(p) { return fs.readFileSync(path.join(__dirname, '../..', p), 'utf8'); }

// ===== 后端 aiAnalyzeWrong：questionCount + 数题口径 + 过程要求 =====
const cloud = read('cloudfunctions/aiAnalyzeWrong/index.js');
assert.ok(/"questionCount"/.test(cloud), 'prompt JSON 结构应含 questionCount 字段');
assert.ok(/小问/.test(cloud) && /拆成多道/.test(cloud),
  'prompt 应说明小问/证明步骤算同一道题、不要拆成多道(修 #1)');
assert.ok(/都算不合格|详细分步|解题过程拆成多步/.test(cloud),
  'prompt 应要求每题给出详细解题过程(修 #3)');
assert.ok(/questionCount:\s*Math\.max\(0,\s*Math\.min\(20,\s*parseInt\(parsed\.questionCount/.test(cloud),
  'callAIAndShape 应返回 clamp(0..20) 后的 questionCount');

// ===== updateWrong 白名单允许持久化 aiQuestionCount =====
const uw = read('cloudfunctions/updateWrong/index.js');
assert.ok(/'aiQuestionCount'/.test(uw), 'updateWrong ALLOWED 应含 aiQuestionCount');
assert.ok(/k === 'aiQuestionCount'/.test(uw), 'updateWrong cleanField 应钳制 aiQuestionCount');

// ===== detail-helpers.js：buildAiBlocks 以权威 count 为准 =====
const dj = read('miniprogram/pages/detail/detail.js');
const dh = read('miniprogram/pages/detail/detail-helpers.js');
// 2026-09：签名扩到 (answer, explain, count, steps)——步骤要按题号归属到各题卡片。
assert.ok(/buildAiBlocks\(answer, explain, count, steps\)/.test(dh),
  'detail-helpers 的 buildAiBlocks 应接收 count 与 steps 参数');
assert.ok(/authoritative >= 1 \? authoritative > 1 : ansSegs\.length > 1/.test(dh),
  '应优先用权威 questionCount 判多题(===1 强制单题)，缺省才回退 answer 段数启发式（不能用 explain 判，单题的步骤编号会误判）');
assert.ok(/answer: \(answer \|\| ''\)\.trim\(\)/.test(dh),
  '强制单题时单块应取整段 answer，避免丢失后续编号段');
assert.ok(/buildAiBlocks\(item\.aiAnswer, item\.aiExplain, item\.aiQuestionCount, item\.aiSteps\)/.test(dj),
  '加载错题时应传 item.aiQuestionCount 与 item.aiSteps');
assert.ok(/buildAiBlocks\([^)]*r\.questionCount[^)]*\)/.test(dj),
  'AI 解析结果渲染应传 r.questionCount');
assert.ok(/aiQuestionCount: r\.questionCount \|\| 0/.test(dj),
  'patch 应保存 aiQuestionCount');
assert.ok(/aiQuestionCount: patch\.aiQuestionCount/.test(dj),
  'updateWrong 调用应带 aiQuestionCount 持久化');

// U4：已解析过的题再点「AI 讲题」应二次确认，避免误触重复扣每日额度
assert.ok(/if \(item\.aiAnswer\)/.test(dj) && /重新解析/.test(dj),
  'aiAnalyze 对已有 AI 讲解的题应先确认再重解，防止重复扣额');

// ===== home 复习横幅可关闭 (#2) =====
const hjs = read('miniprogram/pages/home/home.js');
const hwxml = read('miniprogram/pages/home/home.wxml');
assert.ok(/dismissReviewBanner/.test(hjs) && /dismissReviewBanner/.test(hwxml),
  'home 应有 dismissReviewBanner（js + wxml）');
assert.ok(/!reviewBannerDismissed/.test(hwxml),
  '横幅 wx:if 应受 reviewBannerDismissed 控制');
assert.ok(/reviewBannerDismissDate/.test(hjs) && /_todayKey/.test(hjs),
  'dismiss 应按天持久化 reviewBannerDismissDate（次日自动再出现，不长期压制提醒）');
assert.ok(/catchtap="dismissReviewBanner"/.test(hwxml),
  '× 应用 catchtap，避免冒泡触发 goAllWrong 跳转');

console.log('review-detail-and-banner-fixes ok');
