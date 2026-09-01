// 回归：基于外部审计的 3 项落地改进
//  #8+#5 智能组卷/随机抽题（wrong 页，复用统一 mastery 优先级）
//  列表 mastery-dot 改用统一 6 档颜色（修上轮遗漏的旧 5 档内联）
//  #9 image-cache 7 天 TTL
//  #10 首页离线提示横幅
const assert = require('assert');
const fs = require('fs');
const path = require('path');
function read(p) { return fs.readFileSync(path.join(__dirname, '..', p), 'utf8'); }

// —— wrong 页：智能组卷 + 随机抽题 ——
const wrongJs = read('miniprogram/pages/wrong/wrong.js');
assert.ok(/smartCompose\(\)\s*\{/.test(wrongJs), 'wrong 应有 smartCompose 入口');
assert.ok(/_pickByPriority\(/.test(wrongJs) && /_pickRandom\(/.test(wrongJs),
  'wrong 应有 按优先级 / 随机 两种选题');
assert.ok(/Mastery\.calculateMastery\(/.test(wrongJs),
  '智能选题应复用统一 mastery 分数（含错因/难度/逾期）');
assert.ok(/errorType:\s*true/.test(wrongJs) && /difficulty:\s*true/.test(wrongJs),
  'LIST_FIELDS 应补 errorType/difficulty 供优先级精算');
assert.ok(/showActionSheet/.test(wrongJs), 'smartCompose 应弹选择（优先级/随机）');

// 优先级排序逻辑：掌握度低 + 逾期久 → 排前（用模块实测一把）
const Mastery = require('../miniprogram/utils/mastery.js');
const weak = { practiced: 0 };                              // 完全没练 → 分低
const strong = { practiced: 5, lastCorrect: true };        // 练满 → 分高
const wScore = Mastery.calculateMastery(weak);
const sScore = Mastery.calculateMastery(strong);
assert.ok(wScore < sScore, '没练的题掌握度应低于练满的题（优先级才会更高）');

// —— wrong 列表圆点：改用预算 masteryColor，不再内联旧 5 档阈值 ——
const wrongWxml = read('miniprogram/pages/wrong/wrong.wxml');
assert.ok(/background:\{\{item\.masteryColor\}\}/.test(wrongWxml),
  'mastery-dot 应用预算的 item.masteryColor');
assert.ok(!/mastery >= 90 \? '#10b981'/.test(wrongWxml),
  '不应再内联旧 5 档阈值色');
assert.ok(/masteryColor/.test(wrongJs), 'wrong.js 应预算 masteryColor');

// —— image-cache 7 天 TTL ——
const imgCache = read('miniprogram/utils/image-cache.js');
assert.ok(/CACHE_TTL_MS\s*=\s*7\s*\*\s*86400000/.test(imgCache), '应有 7 天 TTL 常量');
assert.ok(/Date\.now\(\)\s*-\s*\(hit\.at[^)]*\)\s*>\s*CACHE_TTL_MS/.test(imgCache),
  'localOf 命中应做 TTL 过期判断');
// clearCache 与设置入口已存在
assert.ok(/clearCache/.test(imgCache), 'clearCache 应导出（设置页清缓存复用）');
const settingsJs = read('miniprogram/packageMore/settings/settings.js');
assert.ok(/Img\.clearCache\(\)/.test(settingsJs), '设置页应已有清缓存入口（无需新增）');

// —— 首页离线横幅 ——
const homeJs = read('miniprogram/pages/home/home.js');
assert.ok(/offline:\s*true/.test(homeJs) && /offline:\s*false/.test(homeJs),
  'home 应在云端失败/恢复时切换 offline');
assert.ok(/retrySync\(\)\s*\{/.test(homeJs), 'home 应有 retrySync 重新同步');
const homeWxml = read('miniprogram/pages/home/home.wxml');
assert.ok(/wx:if="\{\{offline\}\}"/.test(homeWxml) && /retrySync/.test(homeWxml),
  'home 应有离线横幅 + 重新同步按钮');

console.log('audit3 improvements ok');
