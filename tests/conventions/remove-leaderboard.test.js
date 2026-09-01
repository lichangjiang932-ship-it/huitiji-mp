// 消灭错题排行榜已下线：不应再有入口、页面注册或云函数。
const assert = require('assert');
const fs = require('fs');
const path = require('path');

const root = path.join(__dirname, '../..');
const read = p => fs.readFileSync(path.join(root, p), 'utf8');
const exists = p => fs.existsSync(path.join(root, p));

const appJson = read('miniprogram/app.json');
assert.ok(!/pages\/leaderboard\/leaderboard/.test(appJson),
  'app.json should not register the leaderboard page');

const profile = read('miniprogram/pages/profile/profile.js');
assert.ok(!/leaderboard/.test(profile) && !/消灭错题排行榜/.test(profile),
  'profile menu should not expose leaderboard entry or navigation');

assert.ok(!exists('miniprogram/pages/leaderboard/leaderboard.js'),
  'leaderboard miniprogram page should be removed');
assert.ok(!exists('cloudfunctions/leaderboard/index.js'),
  'leaderboard cloud function should be removed');

const streak = read('miniprogram/utils/streak.js');
assert.ok(!/function calculateXP/.test(streak) && !/function getLevel/.test(streak) && !/LEVELS/.test(streak),
  'streak should not keep leaderboard-only XP/level helpers');

console.log('remove leaderboard ok');
