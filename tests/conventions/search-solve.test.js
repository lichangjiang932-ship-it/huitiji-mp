// tests/search-solve.test.js
// 「拍照解题」= 引导页 tab（search-solve）+ 全屏拍照页（search-camera）。
//   tab 页：引导页，点大按钮 navigateTo 进全屏拍照页（无 tabBar；custom nav 无系统顶栏）。
//   拍照页：相机 → 上传 → AI 解析 → 出答案 → 「再拍一题」/「加入错题本」（存专属「拍照解题」本）。
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const read = (p) => fs.readFileSync(path.join(__dirname, '../..', p), 'utf8');
const exists = (p) => fs.existsSync(path.join(__dirname, '../..', p));

// ===== app.json：tab + 两个页 + 图标 =====
const app = JSON.parse(read('miniprogram/app.json'));
assert.ok(app.pages.includes('pages/search-solve/search-solve'),
  'app.json pages 应含 search-solve（tab 引导页，主包）');
assert.ok(app.pages.includes('pages/search-camera/search-camera'),
  'app.json pages 应含 search-camera（全屏拍照页）');
const tabs = app.tabBar.list;
const idxSS = tabs.findIndex(t => t.pagePath === 'pages/search-solve/search-solve');
const idxHome = tabs.findIndex(t => t.pagePath === 'pages/home/home');
const idxDocs = tabs.findIndex(t => t.pagePath === 'pages/docs/docs');
assert.ok(idxSS > -1, 'tabBar 应含拍照解题项');
assert.strictEqual(tabs[idxSS].text, '拍照解题', 'tab 文案应为「拍照解题」');
assert.ok(idxSS === idxHome + 1 && idxSS === idxDocs - 1,
  '拍照解题 tab 应在 错题本 与 文档 之间');
assert.strictEqual(tabs[idxSS].iconPath, 'assets/tab/search.png', 'tab iconPath 应为 search.png');
assert.strictEqual(tabs[idxSS].selectedIconPath, 'assets/tab/search-on.png', 'tab 选中图标应为 search-on.png');
// 全屏拍照页不能是 tab（必须是 navigateTo 进入才没 tabBar）
assert.ok(!tabs.some(t => t.pagePath === 'pages/search-camera/search-camera'),
  'search-camera 不应是 tab（要 navigateTo 进入 → 无 tabBar）');
assert.ok(exists('miniprogram/assets/tab/search.png') && exists('miniprogram/assets/tab/search-on.png'),
  'search.png + search-on.png 图标文件应存在');
for (const t of tabs) assert.ok(t.iconPath && t.selectedIconPath, `${t.text} tab 应有 iconPath`);

// ===== 两个页文件齐全 =====
for (const p of ['search-solve/search-solve', 'search-camera/search-camera']) {
  for (const ext of ['js', 'wxml', 'wxss', 'json']) {
    assert.ok(exists(`miniprogram/pages/${p}.${ext}`), `${p}.${ext} 应存在`);
  }
}

// ===== 引导页 search-solve：点按钮 navigateTo 全屏拍照页；本页不再开相机 =====
const solveJs = read('miniprogram/pages/search-solve/search-solve.js');
const solveWxml = read('miniprogram/pages/search-solve/search-solve.wxml');
assert.ok(/enterCamera/.test(solveJs) && /navigateTo[\s\S]{0,80}search-camera/.test(solveJs),
  '引导页 enterCamera 应 navigateTo 到 search-camera');
assert.ok(/Access\.ensureAccess\(\)/.test(solveJs), '引导页进相机前应过门禁');
assert.ok(!/<camera/.test(solveWxml), '引导页不应再内嵌相机（相机移到全屏拍照页）');
assert.ok(/landing/.test(solveWxml) && /bindtap="enterCamera"|catchtap="enterCamera"/.test(solveWxml),
  '引导页应是大相机按钮 + 点击进相机');
// 引导页 custom nav（背景铺满到顶，无系统顶栏）
assert.ok(/"navigationStyle":\s*"custom"/.test(read('miniprogram/pages/search-solve/search-solve.json')),
  '引导页应 custom nav（背景铺满）');

// ===== 全屏拍照页 search-camera：custom nav（无系统顶栏）+ 完整拍照/AI/加入错题本逻辑 =====
const camJson = JSON.parse(read('miniprogram/pages/search-camera/search-camera.json'));
assert.strictEqual(camJson.navigationStyle, 'custom',
  'search-camera 应 custom nav（无系统顶栏，全屏相机）');
const camJs = read('miniprogram/pages/search-camera/search-camera.js');
assert.ok(/Access\.ensureAccess\(\)/.test(camJs), '拍照页应过门禁');
// 拍照后应用内框选一题（不用 wx.editImage）：进 crop 态 → cropToTempFile 裁 → 再解析
assert.ok(!/wx\.editImage\s*\(/.test(camJs),
  '搜题不应用微信自带裁剪 wx.editImage（改应用内框选）');
assert.ok(/phase:\s*['"]crop['"]/.test(camJs) && /confirmCrop/.test(camJs) && /cropToTempFile/.test(camJs),
  '拍照后应进应用内框选（phase crop）+ confirmCrop 裁剪（cropToTempFile）再解析');
assert.ok(/uploadImage\(/.test(camJs), 'handleImage 应先 uploadImage（过 verifyOwnership）');
assert.ok(/aiAnalyzeWrong/.test(camJs), '应调 aiAnalyzeWrong 出答案');
// search:true —— 图片刚上传未入库，走 isOwnedPathStrict 归属校验（否则 permission_denied）
assert.ok(/search:\s*true/.test(camJs), 'aiAnalyzeWrong 应传 search:true（未入库图片的归属校验）');
assert.ok(/name:\s*['"]拍照解题['"]/.test(camJs), 'saveToBook 应 bookOps 专属「拍照解题」本');
assert.ok(/addWrong[\s\S]{0,120}source:\s*['"]拍照解题['"]/.test(camJs), 'saveToBook 应 addWrong(source 拍照解题)');
assert.ok(/aiAnswer:\s*r\.answer/.test(camJs), 'saveToBook 应 updateWrong 挂 AI 答案');
assert.ok(/this\._last/.test(camJs), 'saveToBook 应复用 _last 缓存，不二次调 AI');
assert.ok(/this\.data\.saved/.test(camJs) && /saved:\s*true/.test(camJs), '应有 saved 防重复加入');

const camWxml = read('miniprogram/pages/search-camera/search-camera.wxml');
assert.ok(/<camera/.test(camWxml), '拍照页应有相机取景');
assert.ok(/bindtap="shoot"/.test(camWxml), '拍照页应有快门');
// 应用内框选层：裁剪框 + 触摸拖动 + 确认/重拍 + 隐藏裁剪 canvas
assert.ok(/crop-box/.test(camWxml) && /catchtouchmove="cropMove"/.test(camWxml),
  '拍照页应有应用内裁剪框 + 触摸拖动');
assert.ok(/bindtap="confirmCrop"/.test(camWxml) && /id="crop-canvas"/.test(camWxml),
  '裁剪层应有「确认」+ 隐藏裁剪 canvas');
assert.ok(/bindtap="again"/.test(camWxml) && /bindtap="saveToBook"/.test(camWxml),
  '拍照页应有「再拍一题」+「加入错题本」两键');
assert.ok(/bindtap="back"/.test(camWxml), '全屏拍照页应有返回（回引导页）');
assert.ok(/rich-text/.test(camWxml), '拍照页应有答案渲染（rich-text）');

console.log('search-solve ok');
