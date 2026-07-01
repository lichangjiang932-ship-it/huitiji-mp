// tests/extract-rename-coverage.test.js · audit5 Batch A
// "试卷擦除"已改名"试题提取"。用户可见 wxml/wxss + 关键 js 处不应再出现"试卷擦除"。
// 例外：兼容字符串、注释、erase 仍允许（如旧 url 转发、云函数 eraseHandwriting 保留）。

const assert = require('assert');
const fs = require('fs');
const path = require('path');

const FILES = [
  'miniprogram/pages/home/home.wxml',
  'miniprogram/pages/shoot/shoot.wxml',
  'miniprogram/packageMore/vip/vip.wxml',
  'miniprogram/packageMore/vip-privilege/vip-privilege.js',
  'miniprogram/packageMore/vip/vip.js',
  'miniprogram/packageHelp/faq/faq.js',
  'miniprogram/components/side-drawer/index.js'
];

const banned = '试卷擦除';
for (const f of FILES) {
  const abs = path.join(__dirname, '..', f);
  const src = fs.readFileSync(abs, 'utf8');
  assert.ok(!src.includes(banned),
    `${f} 不应再出现 "${banned}"（已统一为"试题提取"）`);
}

// feature-flags.extract 已开
const flags = fs.readFileSync(
  path.join(__dirname, '..', 'miniprogram', 'utils', 'feature-flags.js'),
  'utf8');
assert.ok(/extract:\s*true/.test(flags),
  'feature-flags.js should set extract:true');

// side-drawer 跳 extract 不再跳 erase
const drawer = fs.readFileSync(
  path.join(__dirname, '..', 'miniprogram', 'components', 'side-drawer', 'index.js'),
  'utf8');
// 路由已收口到 routes.js：R.shootExtract() === '/pages/shoot/shoot?mode=extract'
assert.ok(/R\.shootExtract\(\)|mode=extract/.test(drawer),
  'side-drawer should navigate to extract shoot mode');

// home.js 提供 goExtract（goErase 转发兼容老分享链接）
const home = fs.readFileSync(
  path.join(__dirname, '..', 'miniprogram', 'pages', 'home', 'home.js'),
  'utf8');
assert.ok(/goExtract\s*\(/.test(home), 'home.js should expose goExtract');
// 单源路由收口后，home 不再硬编码 mode=extract，改走 R.shootExtract()（内部即 mode=extract）。
assert.ok(/R\.shootExtract\(\)/.test(home), 'home.js goExtract should route via R.shootExtract()');

// shoot.js 接到老 url mode=erase 应映射为 extract
const shoot = fs.readFileSync(
  path.join(__dirname, '..', 'miniprogram', 'pages', 'shoot', 'shoot.js'),
  'utf8');
assert.ok(/q\.mode\s*===\s*['"]erase['"]\s*\?\s*['"]extract['"]/.test(shoot),
  'shoot.js should map legacy mode=erase to extract');

// ===== 2026-07 「试题提取」用户可见叫法改为「快速记录」 =====
// 用户可见入口不应再出现「试题提取」字样（注释 / source 数据标签 / 建本 name 例外）。
const USER_FACING = [
  'miniprogram/pages/home/home.wxml',
  'miniprogram/components/side-drawer/index.js',
  'miniprogram/packageMore/vip/vip.js',
  'miniprogram/packageMore/vip-privilege/vip-privilege.js'
];
for (const f of USER_FACING) {
  const src = fs.readFileSync(path.join(__dirname, '..', f), 'utf8');
  // 去掉行注释后再查，避免注释里的历史说明误伤
  const noComments = src.replace(/\/\/[^\n]*/g, '');
  assert.ok(!noComments.includes('试题提取'),
    `${f} 用户可见文案应已改为「快速记录」，不再出现「试题提取」`);
  assert.ok(src.includes('快速记录'),
    `${f} 应出现新叫法「快速记录」`);
}

// 首页功能卡标题就是「快速记录」
assert.ok(fs.readFileSync(path.join(__dirname, '..', 'miniprogram/pages/home/home.wxml'), 'utf8')
  .includes('<view class="fc-name">快速记录</view>'),
  '首页功能卡应显示「快速记录」');

// 显示别名：库里旧本子 name 仍是「试题提取」，展示层 prettyBookName 映射为「快速记录」，
// 旧本子无需数据迁移即显示新名；bookOps 三元去重仍按库里旧 name 命中，不新建重复本。
const bookName = fs.readFileSync(path.join(__dirname, '..', 'miniprogram/utils/book-name.js'), 'utf8');
assert.ok(/DISPLAY_ALIAS/.test(bookName) && /['"]试题提取['"]\s*:\s*['"]快速记录['"]/.test(bookName),
  'book-name.js 应有「试题提取→快速记录」展示别名');
// 直接跑一遍 prettyBookName 验证映射生效（mock constants 依赖）
const { prettyBookName } = require('../miniprogram/utils/book-name.js');
assert.strictEqual(prettyBookName('试题提取'), '快速记录', '旧本子名应展示为「快速记录」');
assert.strictEqual(prettyBookName('易错本'), '易错本', '其他自定义本名不受影响');

// shoot.js 建本 name 仍用「试题提取」(保持与已有旧本三元去重命中，不新建重复本)
assert.ok(/op:\s*['"]add['"],\s*name:\s*['"]试题提取['"]/.test(shoot),
  'shoot.js 建本 name 应保持「试题提取」以命中旧本去重（显示由别名转换）');

console.log('extract rename coverage ok');
