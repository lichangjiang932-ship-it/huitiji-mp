// 守卫：app.json 里登记的每个页面（主包 pages + 各分包 subPackages.pages）
// 都必须有对应的 .js/.json/.wxml 文件。
// 历史教训：分包重构时把页面从 pages 移到 packageTool，但漏删主包 pages 里
// 散落的 search/papers/mywrong → 它们指向已移走的旧路径 → 开发者工具
// 编译 ENOENT（npm test 当时没守到，靠真机/devtools 才暴露）。
const assert = require('assert');
const fs = require('fs');
const path = require('path');

const mp = path.join(__dirname, '../..', 'miniprogram');
const app = JSON.parse(fs.readFileSync(path.join(mp, 'app.json'), 'utf8'));

const entries = [];
(app.pages || []).forEach(p => entries.push(p));
const subs = app.subPackages || app.subpackages || [];
subs.forEach(sp => (sp.pages || []).forEach(p => entries.push(sp.root.replace(/\/$/, '') + '/' + p)));

assert.ok(entries.length > 0, 'app.json 应有页面登记');

// 每个登记页面三件套齐全
for (const e of entries) {
  for (const ext of ['.js', '.json', '.wxml']) {
    assert.ok(fs.existsSync(path.join(mp, e + ext)),
      `app.json 登记了 ${e} 但缺文件 ${e}${ext}（可能分包移动后漏删主包 pages 项）`);
  }
}

// 无重复登记（同一逻辑路径只能出现一次）
const seen = new Set();
for (const e of entries) {
  assert.ok(!seen.has(e), `页面重复登记: ${e}`);
  seen.add(e);
}

// tabBar 页必须在主包 pages（不能在分包）
const tabs = (app.tabBar && app.tabBar.list) || [];
const mainPages = new Set(app.pages || []);
for (const t of tabs) {
  assert.ok(mainPages.has(t.pagePath), `tabBar 页 ${t.pagePath} 必须在主包 pages`);
}

console.log('app.json pages exist ok (' + entries.length + ' pages)');
