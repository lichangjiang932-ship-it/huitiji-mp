// 回归：导出/PDF 卡顿优化
//  generatePaper：内容+设置指纹缓存(重复预览/下载/分享免重生成) + 图片并发下载
//  print：设置没变不重复写云端
//  export-menu：保存图片即时 loading
const assert = require('assert');
const fs = require('fs');
const path = require('path');
function read(p) { return fs.readFileSync(path.join(__dirname, '../..', p), 'utf8'); }

const gp = read('cloudfunctions/generatePaper/index.js');
assert.ok(/function computeExportHash/.test(gp), 'generatePaper 应有导出指纹函数');
assert.ok(/paper\.exportFileID && paper\.exportHash === exportHash/.test(gp),
  '指纹相同应命中缓存、早返回');
assert.ok(/cached: true/.test(gp), '缓存命中返回 cached:true');
assert.ok(/exportHash,/.test(gp), '回写 exportHash 以便下次比对');
assert.ok(/CONCURRENCY = 5/.test(gp) && /Promise\.all\(\s*Array\.from/.test(gp),
  '题图改为限流并发下载（原串行）');
assert.ok(/updatedAt: true/.test(gp), 'wrongs 投影补 updatedAt 供指纹判内容变化');
assert.ok(/require\('crypto'\)/.test(gp), '应引入 crypto 算指纹');

const print = read('miniprogram/packageTool/print/print.js');
assert.ok(/_settingsSig\(\)/.test(print), 'print 应有设置指纹');
assert.ok(/if \(sig === this\._persistedSig\) return/.test(print),
  'persistSettings 设置没变就不写云端');
assert.ok(/this\._persistedSig = this\._settingsSig\(\)/.test(print),
  '加载后应初始化设置指纹基线');

const em = read('miniprogram/pages/preview/helpers/export-menu.js');
assert.ok(/wx\.showLoading\(\{ title: '保存中/.test(em), '保存图片应有即时 loading');
assert.ok(/success: \(\) => \{ wx\.hideLoading\(\)/.test(em), '保存成功要 hideLoading');

console.log('perf export/pdf ok');
