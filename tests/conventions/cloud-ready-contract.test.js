// 回归（2026-06-11 外部批量修复引入的两个回归，已回退，此测试防止再犯）：
//
// ① cloud.js ready()/readyOpenid() 契约：超时**静默 resolve falsy，绝不 reject**。
//    全项目 ~10 处「裸 await C.ready()」在 try 之外（wrong/book/detail/print/method/
//    analysis/search/subject-list/change-cover…），靠后续云查询各自 catch 走本地降级；
//    超时改抛错会让这些页面弱网下卡死 loading、analysis 的 _fetching 锁永久不释放。
//    uploadImage 还依赖 readyOpenid 超时返回空串来抛 openid_required 友好错误。
//
// ② book.js onShow 不做「脏标记跳过」缓存：detail 页可删题/AI 补标题后返回本页，
//    本页感知不到跨页变更，缓存跳过会把已删除的题继续显示。
const assert = require('assert');
const fs = require('fs');
const path = require('path');
function read(p) { return fs.readFileSync(path.join(__dirname, '../..', p), 'utf8'); }

// ① ready 契约
const cloud = read('miniprogram/utils/cloud.js');
assert.ok(!/cloud_init_timeout/.test(cloud) && !/openid_fetch_timeout/.test(cloud),
  'ready/readyOpenid 超时不得 reject（裸 await 调用方会卡死，详见文件头注释）');
assert.ok(/resolve\(app\.globalData\.cloudReady\)/.test(cloud),
  'ready 超时应 resolve(cloudReady 当前值)');
assert.ok(/resolve\(app\.globalData\.openid \|\| ''\)/.test(cloud),
  'readyOpenid 超时应 resolve 空串（uploadImage 的 openid_required 依赖）');
assert.ok(/Promise\.reject\(privacyError\(\)\)/.test(cloud),
  '隐私未同意仍应 reject privacy_required（唯一允许的 reject）');

// ② book.js 每次 onShow 重查
const book = read('miniprogram/pages/book/book.js');
assert.ok(!/_dirty/.test(book),
  'book.js 不应有 _dirty 脏标记跳过缓存（跨页删除/改标题会展示陈旧数据）');
const onShow = book.match(/async onShow\(\)\s*\{([\s\S]*?)\n  \}/);
assert.ok(onShow && /getAll\(/.test(onShow[1]),
  'book.onShow 每次可见都应重查列表');

console.log('cloud-ready contract + book refresh ok');
