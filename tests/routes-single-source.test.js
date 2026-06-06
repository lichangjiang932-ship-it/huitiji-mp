// utils/routes.js: 路由 URL 单源锁定
// 防止有人再回去硬编码 '/packageMore/vip/vip' 之类的字符串，保证未来分包重构只改 routes.js。
const assert = require('assert');
const fs = require('fs');
const path = require('path');
function read(p) { return fs.readFileSync(path.join(__dirname, '..', p), 'utf8'); }

const R = require('../miniprogram/utils/routes.js');

// 出参快照（路径稳定性）
assert.strictEqual(R.wrongAll(), '/pages/wrong/wrong');
assert.strictEqual(R.wrongBySubject('数学'), '/pages/wrong/wrong?subject=' + encodeURIComponent('数学'));
assert.strictEqual(R.wrongBySubject(''), '/pages/wrong/wrong');
assert.strictEqual(R.wrongCompose(), '/pages/wrong/wrong?compose=1');
assert.strictEqual(R.wrongReviewOverdue(), '/pages/wrong/wrong?review=overdue');
assert.strictEqual(R.wrongNeverPracticed(), '/pages/wrong/wrong?practice=' + encodeURIComponent('练习0次'));
assert.strictEqual(R.shootWrong(), '/pages/shoot/shoot?mode=wrong');
assert.strictEqual(R.shootWrong('B123'), '/pages/shoot/shoot?mode=wrong&bookId=B123');
assert.strictEqual(R.reviewPlan(), '/packageTool/review-plan/review-plan');
assert.strictEqual(R.vip(), '/packageMore/vip/vip');
assert.strictEqual(R.vipPrivilege(), '/packageMore/vip-privilege/vip-privilege');
assert.strictEqual(R.changeCover('B1', '数学本'),
  '/packageMore/change-cover/change-cover?id=B1&name=' + encodeURIComponent('数学本'));

// 空参/undefined 参不应产生坏 URL
assert.strictEqual(R.changeCover('B1'), '/packageMore/change-cover/change-cover?id=B1');
assert.strictEqual(R.printPaper(undefined), '/packageTool/print/print');
assert.strictEqual(R.shoot(), '/pages/shoot/shoot');
assert.strictEqual(R.book('B1'), '/pages/book/book?id=B1');
assert.strictEqual(R.book('B1', { name: '数学本', subject: '数学' }),
  '/pages/book/book?id=B1&name=' + encodeURIComponent('数学本') + '&subject=' + encodeURIComponent('数学'));
assert.strictEqual(R.scan(), '/packageTool/scan/scan');

// XSS / 注入防御：含 & = ? 等字符的输入必须被 encode
const evil = 'a&b=c?d';
assert.ok(R.wrongBySubject(evil).includes(encodeURIComponent(evil)),
  '特殊字符应被 encodeURIComponent');

// 反向：4 个高频复用方应实际引用 routes
['miniprogram/pages/home/home.js',
 'miniprogram/pages/profile/profile.js',
 'miniprogram/pages/book/book.js',
 'miniprogram/packageTool/method/method.js',
 'miniprogram/packageTool/review-plan/review-plan.js']
.forEach(f => {
  const src = read(f);
  assert.ok(/require\(['"][./]+utils\/routes\.js['"]\)/.test(src),
    `${f} 应 require utils/routes.js`);
});

// 反向：复用方不应再有硬编码 '/packageMore/vip/vip' 等高频路径字面量
// （routes.js 自身除外）
// TODO(W2-B): home.js 6 处硬编码 → R.book()/R.scan() 接线在下一波次做（与 #3/#5/#9 一起合并 home.js）。
// 届时把 '/pages/book/book?id=' 与 '/packageTool/scan/scan' 加进 HOT_PATHS 反向锁定。
const HOT_PATHS = [
  '/packageMore/vip/vip',
  '/packageMore/vip-privilege/vip-privilege',
  '/pages/wrong/wrong?compose=1',
];
['miniprogram/pages/home/home.js',
 'miniprogram/packageTool/method/method.js',
 'miniprogram/packageTool/review-plan/review-plan.js']
.forEach(f => {
  const src = read(f);
  HOT_PATHS.forEach(p => {
    assert.ok(!src.includes(p),
      `${f} 不应再硬编码 ${p}（用 R.xxx() 替换）`);
  });
});

console.log('routes single source ok');
