// tests/papers-flat-list.test.js
// 「我的试卷」修复：原来点开是学科网格（papers.js 渲染 11 个学科卡 → subject-list?type=paper&subject=X），
// 但试卷是跨学科集合、混合卷 subject='' 在任何学科下都查不到 → 15 张卷一张都看不见。
// 修复：papers 页直接平铺全部试卷，不再经学科网格。
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const read = (p) => fs.readFileSync(path.join(__dirname, '../..', p), 'utf8');

const js = read('miniprogram/packageTool/papers/papers.js');
const wxml = read('miniprogram/packageTool/papers/papers.wxml');
const json = JSON.parse(read('miniprogram/packageTool/papers/papers.json'));

// —— 不再走学科网格 → subject-list 的旧链路 ——
// 去掉行注释再查，避免注释里「与 subject-list 同口径」这类说明误伤
const jsNoComments = js.replace(/\/\/[^\n]*/g, '');
assert.ok(!/subject-list/.test(jsNoComments),
  'papers.js 不应再导航到 subject-list（试卷不该藏在学科后面）');
assert.ok(!/pickSubject/.test(js),
  'papers.js 不应再有 pickSubject（学科网格已移除）');
assert.ok(!/sub-card/.test(wxml),
  'papers.wxml 不应再渲染学科网格 sub-card');

// —— 直接查 papers 集合并平铺 ——
assert.ok(/collection\(['"]papers['"]\)/.test(js),
  'papers.js 应直接查 papers 集合');
assert.ok(/wherePapersClause/.test(js),
  'papers.js 应用 wherePapersClause 按年级筛选（支持混合卷 gradeBases 数组）');
assert.ok(/getAll/.test(js),
  'papers.js 应走 getAll 分页拉全（单次 get 上限 20）');
// 关键：只按年级过滤、绝不按 subject 过滤（否则混合卷 subject='' 又被漏掉）
assert.ok(!/subject:\s*this\.data\.subject/.test(js),
  'papers.js 绝不能按 subject 过滤（混合卷 subject="" 会被漏掉，正是本 bug 根因）');

// —— 点开进 print，长按删除 ——
assert.ok(/R\.printPaper|print\?paperId=/.test(js),
  'papers.js 点开试卷应进 print 页');
assert.ok(/delPaper/.test(js),
  'papers.js 应支持长按删除（delPaper）');

// —— 列表渲染 + 空态/骨架 ——
assert.ok(/bindtap=["']open["']/.test(wxml) && /bindlongpress=["']longpressItem["']/.test(wxml),
  'papers.wxml 列表项应绑 open + longpressItem');
assert.ok(/empty-state/.test(wxml) && /skeleton/.test(wxml),
  'papers.wxml 应有空态 + 加载骨架');
assert.ok(json.usingComponents && json.usingComponents['empty-state'] && json.usingComponents['skeleton'],
  'papers.json 应注册 empty-state + skeleton 组件');

// —— 保留既有能力 ——
assert.ok(/onShareAppMessage/.test(js), 'papers.js 应保留 onShareAppMessage');

// —— 解耦守护：mywrong 曾 @import papers.wxss 复用学科网格；papers 改列表后网格类被删，
//    mywrong 网格塌成全宽色条。mywrong 必须自持网格样式，不能再依赖 papers.wxss。——
const mywrongWxss = read('miniprogram/packageTool/mywrong/mywrong.wxss');
assert.ok(!/@import[^;]*papers\/papers\.wxss/.test(mywrongWxss),
  'mywrong.wxss 不应再 @import papers.wxss（papers 已无网格类，会导致网格样式丢失）');
assert.ok(/\.grid\s*\{/.test(mywrongWxss) && /\.sub-card\s*\{/.test(mywrongWxss) && /\.sub-icon\s*\{/.test(mywrongWxss),
  'mywrong.wxss 应自持 .grid/.sub-card/.sub-icon 学科网格样式');

console.log('papers-flat-list ok');
