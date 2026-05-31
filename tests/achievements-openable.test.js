// 回归：profile「我的成就」卡可点开，浮层展示全部成就（含未解锁）+ 解锁条件。
// 历史问题：成就卡是纯展示 chip、无 bindtap，用户「只能看点不开」。
const assert = require('assert');
const fs = require('fs');
const path = require('path');
function read(p) { return fs.readFileSync(path.join(__dirname, '..', p), 'utf8'); }

// —— streak.getAllBadges 返回全部成就（含未解锁），带 earned 标记 ——
const mod = path.join(__dirname, '..', 'miniprogram/utils/streak.js');
// streak.js 依赖全局 wx，注入一个最小桩再 require
global.wx = {
  getStorageSync: () => ({}),
  setStorageSync: () => {},
  vibrateShort: () => {},
  showToast: () => {},
};
const Streak = require(mod);
const all = Streak.getAllBadges();
assert.ok(Array.isArray(all) && all.length === Object.keys(Streak.BADGES).length,
  'getAllBadges 应返回全部成就');
assert.ok(all.length >= 8, '至少应有 8 个成就');
all.forEach(b => {
  assert.ok(b.id && b.name && b.desc, `成就 ${b.id} 需有 id/name/desc`);
  assert.strictEqual(typeof b.earned, 'boolean', `成就 ${b.id} 需带 earned 布尔`);
});
// 空 storage → 全部未解锁
assert.ok(all.every(b => b.earned === false), '无数据时全部成就应为未解锁');

// —— profile 卡片可点开 + 浮层结构 ——
const wxml = read('miniprogram/pages/profile/profile.wxml');
assert.ok(/class="badge-card"[^>]*bindtap="openAchievements"/.test(wxml),
  '成就卡应绑定 openAchievements（可点开）');
assert.ok(/ach-mask/.test(wxml) && /wx:for="\{\{allBadges\}\}"/.test(wxml),
  '应有成就浮层并遍历 allBadges');
assert.ok(/item\.earned \? '已获得' : '未解锁'/.test(wxml),
  '浮层应展示已获得/未解锁状态');

// —— profile.js 有 open/close 处理 + 载入 allBadges ——
const js = read('miniprogram/pages/profile/profile.js');
assert.ok(/openAchievements\(\)\s*\{/.test(js) && /closeAchievements\(\)\s*\{/.test(js),
  'profile 应有 open/close 处理');
assert.ok(/Streak\.getAllBadges\(\)/.test(js), 'profile 应载入全部成就');

// —— unlock toast 不再带 emoji（与全站去 emoji 一致）——
const streakSrc = read('miniprogram/utils/streak.js');
assert.ok(/解锁成就：/.test(streakSrc) && !/badge\.icon\} 获得徽章/.test(streakSrc),
  'unlock toast 应去掉 emoji icon');

console.log('achievements openable ok');
