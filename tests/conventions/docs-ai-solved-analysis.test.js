// tests/docs-ai-solved-analysis.test.js
// 文档页「显示文档」新增两个入口：全部AI解题（→wrong?filter=hasai）+ 学情分析（→analysis）。
// wrong 页配套 hasai 快筛（已 AI 解题的题）+ onLoad 接受 filter=hasai 白名单预筛。
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const read = (p) => fs.readFileSync(path.join(__dirname, '../..', p), 'utf8');

// ===== docs：两个新入口 =====
const dwxml = read('miniprogram/pages/docs/docs.wxml');
const djs = read('miniprogram/pages/docs/docs.js');
assert.ok(/全部AI解题/.test(dwxml), 'docs 应有「全部AI解题」入口');
assert.ok(/学情分析/.test(dwxml), 'docs 应有「学情分析」入口');
assert.ok(/bindtap="goAiSolved"/.test(dwxml), '全部AI解题应绑 goAiSolved');
assert.ok(/bindtap="goAnalysis"/.test(dwxml), '学情分析应绑 goAnalysis');
// goAiSolved 跳错题页并预筛 hasai
assert.ok(/goAiSolved\s*\(\)\s*\{[\s\S]{0,120}R\.wrong\([\s\S]{0,40}hasai/.test(djs),
  'goAiSolved 应 navigateTo R.wrong({ filter: "hasai" })');
// goAnalysis 跳学情分析页
assert.ok(/goAnalysis\s*\(\)\s*\{[\s\S]{0,120}analysis/.test(djs),
  'goAnalysis 应 navigateTo 学情分析页');

// ===== wrong：hasai 快筛 =====
const wjs = read('miniprogram/pages/wrong/wrong.js');
const wwxml = read('miniprogram/pages/wrong/wrong.wxml');
assert.ok(/qf === 'hasai'[\s\S]{0,80}aiAnswer\s*\|\|\s*x\.aiExplain/.test(wjs),
  'wrong.applyFilter 应有 hasai 过滤（aiAnswer || aiExplain）');
// onLoad 白名单接受 filter=hasai
assert.ok(/q\.filter[\s\S]{0,120}hasai[\s\S]{0,120}quickFilter/.test(wjs),
  'wrong.onLoad 应白名单接受 filter=hasai → quickFilter');
assert.ok(/data-q="hasai"/.test(wwxml), 'wrong.wxml 应有 AI解题 快筛 chip');
// noai（未解析）互补项仍在，不回归
assert.ok(/data-q="noai"/.test(wwxml), 'wrong.wxml 未解析 chip 应保留');

console.log('docs-ai-solved-analysis ok');
