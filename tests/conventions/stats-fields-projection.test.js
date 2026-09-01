// 回归（多视角审查 2026-06-04）：
//  ① 性能：analysis / method / settings 导出 这三处全量拉 wrongs 的查询必须做字段投影，
//     不投影会把 aiAnswer/aiExplain/aiSteps/ocrText 等大文本整库拉下（1000~2000 条 × 数十 KB）。
//  ② 一致性：streak.recordPractice 的 kill50/kill100 徽章必须走 _enqueueUnlockToast 统一队列
//     （与 unlock/dailyCheckin 同口径），不得再用裸 wx.showToast —— 并发解锁时互相覆盖。
const assert = require('assert');
const fs = require('fs');
const path = require('path');
function read(p) { return fs.readFileSync(path.join(__dirname, '../..', p), 'utf8'); }

// ① 字段投影
const analysis = read('miniprogram/packageTool/analysis/analysis.js');
const method = read('miniprogram/packageTool/method/method.js');
const settings = read('miniprogram/packageMore/settings/settings.js');

for (const [name, src, fieldsVar] of [
  ['analysis.js', analysis, 'STATS_FIELDS'],
  ['method.js', method, 'STATS_FIELDS'],
  ['settings.js(export)', settings, 'EXPORT_FIELDS'],
]) {
  assert.ok(new RegExp(fieldsVar + '\\s*=\\s*\\{').test(src), `${name} 应定义 ${fieldsVar}`);
  assert.ok(new RegExp('\\.field\\(' + fieldsVar + '\\)').test(src),
    `${name} 拉 wrongs 应 .field(${fieldsVar}) 投影`);
  const m = src.match(new RegExp(fieldsVar + '\\s*=\\s*\\{([\\s\\S]*?)\\}'));
  // 大字段绝不允许混进投影（aiAnswer 例外：导出文本需要答案，仅 settings 导出含）
  for (const big of ['aiExplain', 'aiSteps', 'aiPlan', 'ocrText']) {
    assert.ok(!new RegExp('\\b' + big + '\\b').test(m[1]),
      `${name} 的 ${fieldsVar} 不应包含大字段 ${big}`);
  }
  // Mastery.labelOf 所需因子必须齐全（少了会让熟练度统计静默退化）
  for (const need of ['practiced', 'lastCorrect', 'errorType', 'difficulty', 'nextReviewAt']) {
    assert.ok(new RegExp('\\b' + need + '\\b').test(m[1]),
      `${name} 的 ${fieldsVar} 缺少熟练度因子 ${need}`);
  }
}
// analysis/method 还需要年级过滤与学科字段
for (const [name, src] of [['analysis.js', analysis], ['method.js', method]]) {
  const m = src.match(/STATS_FIELDS\s*=\s*\{([\s\S]*?)\}/);
  for (const need of ['subject', 'grade']) {
    assert.ok(new RegExp('\\b' + need + '\\b').test(m[1]), `${name} STATS_FIELDS 缺 ${need}`);
  }
}

// ② recordPractice 统一 toast 队列
const streak = read('miniprogram/utils/streak.js');
const rp = streak.match(/function recordPractice\(\)\s*\{([\s\S]*?)\n\}/);
assert.ok(rp, '应能取到 recordPractice 函数体');
assert.ok(!/wx\.showToast/.test(rp[1]),
  'recordPractice 不应再裸调 wx.showToast（并发解锁会互相覆盖）');
assert.ok(/_enqueueUnlockToast\(BADGES\.kill50\.name\)/.test(rp[1]) &&
          /_enqueueUnlockToast\(BADGES\.kill100\.name\)/.test(rp[1]),
  'kill50/kill100 应走 _enqueueUnlockToast 统一队列');

console.log('stats-fields-projection + recordPractice toast ok');
