// M batch: P4/P5/P6/P7/P3 multi-perspective audit
const assert = require('assert');
const fs = require('fs');
const path = require('path');

const read = (p) => fs.readFileSync(path.join(__dirname, '../..', p), 'utf8');

// P4 已按用户决策回退: 允许普通用户走 mock confirm 体验全功能
// (上架接真支付前请改回门禁)
const vip = read('cloudfunctions/vipOrder/index.js');
assert.ok(!/ADMIN_OPENIDS/.test(vip), 'P4 rollback: no ADMIN_OPENIDS gate');
assert.ok(!/PAYMENT_LIVE/.test(vip), 'P4 rollback: no PAYMENT_LIVE gate');

// P5 / C1: ai_quota 原子化（事务 + 条件 update、不再降级 rollback）
const ai = read('cloudfunctions/aiAnalyzeWrong/index.js');
// 2026-07: 原子扣减合并到 _shared/quota，断言随实现走。
const sharedQuota = read('cloudfunctions/common/lib/quota.js');
assert.ok(/_\.inc\(1\)/.test(sharedQuota), 'P5: quota must use atomic inc');
assert.ok(/runTransaction/.test(sharedQuota), 'C1: quota must use transaction path');
assert.ok(/quota_busy/.test(sharedQuota), 'C1: tx failure must return quota_busy (no degrade)');
assert.ok(/error_log|EL\.write/.test(sharedQuota), 'C1: tx failure must log to error_log');
assert.ok(!/db\.command\.inc\(-1\)/.test(sharedQuota), 'C1: rollback path removed to avoid over-sell');
assert.ok(/chargeDailyQuota/.test(ai), 'P5: aiAnalyzeWrong must delegate to shared quota');

// P10: quota 失败必须落 reports + 拒绝请求
assert.ok(/collection\('reports'\)[\s\S]{0,200}ai_quota_failure/.test(ai),
  'P10: quota failure must be reported');
assert.ok(/ok:\s*false,(?:\s*code:\s*'[a-z_]+',)?\s*msg:\s*'服务繁忙，请稍后重试'/.test(ai),
  'P10: quota failure must reject request');

// P6 / C7: eraseHandwriting 改走 path-guard isOwnedPathStrict，严格路径段匹配 + 白名单父目录
const erase = read('cloudfunctions/eraseHandwriting/index.js');
assert.ok(/isOwnedPathStrict\(fileID, openid\)/.test(erase),
  'P6/C7: erase must use isOwnedPathStrict strict-segment match');

// P7: bookOps add 限制 200 本
const book = read('cloudfunctions/bookOps/index.js');
assert.ok(/>=\s*200/.test(book), 'P7: bookOps must cap books at 200');
assert.ok(/本子数量已达上限/.test(book), 'P7: bookOps must reject with user-facing msg');

// P3: utils/cloud.js 拒绝 local_ oid 调云
const cloudUtil = read('miniprogram/utils/cloud.js');
assert.ok(/\/\^local_\//.test(cloudUtil), 'P3: cloud.js must block local_ oid');
assert.ok(/guest_blocked/.test(cloudUtil), 'P3: cloud.js should expose guest error code');

// P3: profile.js 不再无脑生 local_ oid
const profile = read('miniprogram/pages/profile/profile.js');
assert.ok(!/oid\s*=\s*'local_'/.test(profile),
  'P3: profile.js should not silently mint local_ oid');
assert.ok(/visitor/.test(profile), 'P3: profile.js must offer visitor mode');

// P1: 隐私版本号 + POLICY_VERSION 源于 contact.js
const modal = read('miniprogram/components/privacy-modal/index.js');
assert.ok(/POLICY_VERSION\s*=\s*(\d+|CONTACT\.POLICY_VERSION)/.test(modal),
  'P1: privacy-modal must declare POLICY_VERSION (数字或 contact.js 转发)');
// P0-3 改变决策：home.js 现在会在 storedVersion < CONTACT.POLICY_VERSION 时重弹
// （同意为法律要求：实质修改需重获同意）。仅保留首次弹窗检查。
const home = read('miniprogram/pages/home/home.js');
assert.ok(/!ag\s*\|\|\s*!ag\.v/.test(home), 'P1: home.js must check ag.v existence');

// P2: 隐私弹窗——零打扰决策，单屏协议，无年龄选择 / 监护人勾选 / AI 授权开关。
// 不伪造年龄/AI 同意；官方隐私授权成功后才落本地记录。
assert.ok(!/ageGroup:\s*'adult'|aiConsent:\s*true/.test(modal),
  'P2: privacy-modal must not fabricate adult/AI consent');
assert.ok(modal.indexOf('wx.requirePrivacyAuthorize') < modal.indexOf("wx.setStorageSync('privacyAgreed'"),
  'P2: official privacy authorization must happen before local consent is persisted');
assert.ok(!/guardianConfirmed|step === 'age'|step === 'minor'/.test(modal),
  'P2: privacy-modal must not have age/minor steps or guardian checkbox');
const modalWxml = read('miniprogram/components/privacy-modal/index.wxml');
assert.ok(/14 周岁|14周岁|14 岁/.test(modalWxml),
  'P2: privacy-modal wxml must keep 14 岁 compliance line');
assert.ok(/监护人/.test(modalWxml), 'P2: privacy-modal wxml must keep guardian-accompany line');

// 用户决策: 拍照页图片上的提示文字全部移除
const shootWxml = read('miniprogram/pages/shoot/shoot.wxml');
assert.ok(!/privacy-tip|请勿上传含他人/.test(shootWxml),
  'shoot camera page should not render image overlay privacy tip');

console.log('M batch (multi-perspective audit) ok');
