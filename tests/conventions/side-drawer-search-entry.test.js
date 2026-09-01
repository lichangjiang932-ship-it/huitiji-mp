// tests/side-drawer-search-entry.test.js
// 侧抽屉功能补全：tutorial + faq 都写明「首页左上角侧抽屉 →「搜索」」，
// 但历史上 drawer 只有 错题匠/快速记录/错题组卷 三项，搜索页(search)存在、app.json 已注册、
// home.js 有 goSearch，却没有任何 UI 入口 → 搜索功能不可达（用户报「功能不全」）。
// 本测试守住：侧抽屉必须含「搜索」项并能导航到 search 页。
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const read = (p) => fs.readFileSync(path.join(__dirname, '../..', p), 'utf8');

const drawer = read('miniprogram/components/side-drawer/index.js');

// 抽屉 items 必须含「搜索」项
assert.ok(/name:\s*['"]搜索['"]/.test(drawer),
  'side-drawer 应含「搜索」项（tutorial/faq 都承诺侧抽屉→搜索）');
assert.ok(/key:\s*['"]search['"]/.test(drawer),
  'side-drawer 搜索项应有 key: search');

// tap 映射必须把 search 导到 R.search()
assert.ok(/search:\s*R\.search\(\)/.test(drawer),
  'side-drawer tap map 应把 search 导到 R.search()');

// 保留既有工具项（不回归）
assert.ok(/R\.shootExtract\(\)/.test(drawer), 'side-drawer 应保留快速记录入口');
assert.ok(/R\.wrongCompose\(\)/.test(drawer), 'side-drawer 应保留错题组卷入口');

// search 路由与页面确实存在（防死链）
const routes = read('miniprogram/utils/routes.js');
assert.ok(/const search = \(\) =>\s*['"]\/packageTool\/search\/search['"]/.test(routes),
  'routes.js 应有 search 路由');
assert.ok(fs.existsSync(path.join(__dirname, '../..', 'miniprogram/packageTool/search/search.js')),
  'search 页应存在');

console.log('side-drawer-search-entry ok');
