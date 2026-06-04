// Zero-interruption AI uses the main privacy agreement as the only cloud gate.
const assert = require('assert');
const fs = require('fs');
const path = require('path');

const read = (p) => fs.readFileSync(path.join(__dirname, '..', p), 'utf8');

const app = read('miniprogram/app.js');
const cloud = read('miniprogram/utils/cloud.js');
const streak = read('miniprogram/utils/streak.js');
const home = read('miniprogram/pages/home/home.js');
const contact = read('miniprogram/utils/contact.js');
const modal = read('miniprogram/components/privacy-modal/index.js');
const agreement = read('miniprogram/packageHelp/agreement/agreement.js');
const tutorial = read('miniprogram/packageHelp/tutorial/tutorial.js');

assert.ok(/enableCloudAfterPrivacy\s*\(/.test(app),
  'app should expose one idempotent post-consent cloud enable path');
assert.ok(/privacy_required/.test(cloud),
  'cloud helper should reject operations before current privacy consent');
assert.ok(/globalData\.privacyAgreed/.test(streak),
  'streak cloud sync should check the privacy gate');

const homePrivacyCheck = home.indexOf('if (!this._privacyAgreed()) return;');
assert.ok(homePrivacyCheck >= 0, 'home should keep a current-policy privacy check');
assert.ok(homePrivacyCheck < home.indexOf('Streak.dailyCheckin()'),
  'home should check privacy before daily check-in');
assert.ok(homePrivacyCheck < home.indexOf('VipCache.getVipQuick'),
  'home should check privacy before VIP background sync');

assert.ok(/POLICY_VERSION:\s*4/.test(contact),
  'material consent model change should bump policy version to 4');
assert.ok(/EFFECTIVE_DATE:\s*'2026-06-04'/.test(contact),
  'material consent model change should update effective date');

assert.ok(!/ageGroup|aiConsent/.test(modal),
  'privacy modal should not write historical age or AI consent fields');
assert.ok(/主动使用|主动点击/.test(agreement),
  'agreement should explain that AI processing follows an explicit user action');
assert.ok(!/单独勾选|关闭 AI 授权|撤回第三方 AI 授权/.test(agreement),
  'agreement should not promise a separate AI authorization control');
assert.ok(!/撤回 AI 授权|第三方 AI 授权/.test(tutorial),
  'tutorial should not point to a removed AI authorization switch');

console.log('zero-interruption privacy gate ok');
