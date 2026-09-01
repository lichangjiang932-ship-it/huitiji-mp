// 回归：整体审查后的落地项
//  ① wrong 页「薄弱」熟练度快筛
//  ② 整库数据导出（export-wrongs 文本）
//  ③ hint 页合并到 tutorial（页面下线）
//  ④ 标注(annotate)使用埋点
//  ⑤ detail 错因 sheet：wx:for 遮蔽修复 + id→中文名展示
const assert = require('assert');
const fs = require('fs');
const path = require('path');
function read(p) { return fs.readFileSync(path.join(__dirname, '..', p), 'utf8'); }
function exists(p) { return fs.existsSync(path.join(__dirname, '..', p)); }

// —— ① 按熟练度筛选 ——
const wrongJs = read('miniprogram/pages/wrong/wrong.js');
assert.ok(/qf === 'weak'/.test(wrongJs) && /Mastery\.tierIndexOf\(x\)\s*<=\s*1/.test(wrongJs),
  'wrong 应有「薄弱」快筛（tierIndexOf<=1）');
const wrongWxml = read('miniprogram/pages/wrong/wrong.wxml');
assert.ok(/data-q="weak"/.test(wrongWxml), 'quick-tabs 应有「薄弱」chip');

// —— ② 数据导出 ——
const ExportWrongs = require('../miniprogram/packageMore/settings/export-wrongs.js');
const sample = [
  { subject: '数学', title: '二次函数最值', aiAnswer: '顶点法', errorType: 'concept',
    knowledgePoints: ['二次函数'], practiced: 0, createdAt: '2026-05-01T00:00:00.000Z' },
  { subject: '英语', title: '', practiced: 5, lastCorrect: true },
];
const txt = ExportWrongs.buildText(sample);
assert.ok(/错题匠错题备份 · 共 2 道/.test(txt), '导出文本应有标题与总数');
assert.ok(/\[数学\] 二次函数最值/.test(txt), '导出应含学科+标题');
assert.ok(/错因：概念不清/.test(txt), '错因应 id→中文名（concept→概念不清）');
assert.ok(/\(无标题\)/.test(txt), '空标题应兜底为(无标题)');
assert.strictEqual(ExportWrongs.errorName('careless'), '粗心大意', 'errorName 映射正确');
assert.strictEqual(ExportWrongs.errorName('已是中文'), '已是中文', '未知/中文原样返回');
assert.strictEqual(ExportWrongs.buildText(null).includes('共 0 道'), true, '空输入不崩');
const settingsWxml = read('miniprogram/packageMore/settings/settings.wxml');
assert.ok(/data-k="export"/.test(settingsWxml), '设置应有「导出错题」入口');
const settingsJs = read('miniprogram/packageMore/settings/settings.js');
assert.ok(/exportWrongs\(\)/.test(settingsJs) && /setClipboardData/.test(settingsJs),
  '设置应有 exportWrongs 复制到剪贴板');
assert.ok(!fs.existsSync(path.join(__dirname, '..', 'miniprogram/utils/export-wrongs.js')),
  '仅设置分包使用的导出工具不应残留在主包 utils');

// —— ③ hint 页下线，合并到 tutorial ——
const appJson = read('miniprogram/app.json');
assert.ok(!/pages\/hint\/hint/.test(appJson), 'app.json 不应再注册 hint 页');
assert.ok(!exists('miniprogram/pages/hint'), 'hint 页目录应删除');
const homeJs = read('miniprogram/pages/home/home.js');
assert.ok(/goHint\(\)\s*\{[^}]*tutorial/.test(homeJs), 'goHint 应改跳 tutorial');
assert.ok(!/pages\/hint\/hint/.test(homeJs), 'home 不应再引用 hint 页');

// —— ④ 标注埋点 ——
const previewJs = read('miniprogram/pages/preview/preview.js');
assert.ok(/_trackAnnotateUse\(\)/.test(previewJs) && /__annotate_usage/.test(previewJs),
  'preview 应在进入 annotate 时埋点');
assert.ok(/if \(m === 'annotate'\) this\._trackAnnotateUse\(\)/.test(previewJs),
  '埋点只在 annotate 模式触发');

// —— ⑤ detail 错因 sheet 修复 ——
const detailWxml = read('miniprogram/pages/detail/detail.wxml');
assert.ok(/wx:for="\{\{ERROR_TYPES\}\}"\s+wx:for-item="et"/.test(detailWxml),
  '错因 sheet 应用 wx:for-item="et" 避免遮蔽外层 item');
assert.ok(/item\.errorType === et\.id/.test(detailWxml),
  '选中高亮应比较 错题.errorType 与 选项.id（修复永不高亮）');
assert.ok(/item\.errorTypeName \|\| item\.errorType/.test(detailWxml),
  'meta-row 应展示中文名而非英文 code');
const detailJs = read('miniprogram/pages/detail/detail.js');
// audit4 P2-6 后 errorNameOf 实现下沉到 knowledge-data.js；detail.js 既可能保留本地函数，也可能 import — 都算合规
assert.ok(/(function errorNameOf|errorNameOf\s*=\s*_kd\.errorNameOf|require\(['"]\.\.\/\.\.\/utils\/knowledge-data\.js['"]\))/.test(detailJs)
  && /'item\.errorTypeName':/.test(detailJs),
  'detail 应能拿到 errorNameOf 并计算 errorTypeName');

console.log('review followups ok');
