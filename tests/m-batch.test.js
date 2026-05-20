// M batch: P4/P5/P6/P7/P3 multi-perspective audit
const assert = require('assert');
const fs = require('fs');
const path = require('path');

const read = (p) => fs.readFileSync(path.join(__dirname, '..', p), 'utf8');

// P4: vipOrder mock confirm 必须走白名单或 PAYMENT_LIVE
const vip = read('cloudfunctions/vipOrder/index.js');
assert.ok(/ADMIN_OPENIDS/.test(vip), 'P4: vipOrder needs ADMIN_OPENIDS whitelist');
assert.ok(/PAYMENT_LIVE/.test(vip), 'P4: vipOrder needs PAYMENT_LIVE flag');
assert.ok(/op === 'confirm'[\s\S]{0,400}PAYMENT_LIVE/.test(vip),
  'P4: confirm branch must gate on PAYMENT_LIVE');

// P5: ai_quota 原子化 (db.command.inc)
const ai = read('cloudfunctions/aiAnalyzeWrong/index.js');
assert.ok(/db\.command\.inc\(1\)/.test(ai), 'P5: quota must use atomic inc');
assert.ok(/db\.command\.inc\(-1\)/.test(ai), 'P5: quota over-limit must rollback');

// P10: quota 失败必须落 reports + 拒绝请求
assert.ok(/collection\('reports'\)[\s\S]{0,200}ai_quota_failure/.test(ai),
  'P10: quota failure must be reported');
assert.ok(/ok:\s*false,\s*msg:\s*'服务繁忙，请稍后重试'/.test(ai),
  'P10: quota failure must reject request');

// P6: eraseHandwriting 严格前缀校验，不再用裸 includes(openid)
const erase = read('cloudfunctions/eraseHandwriting/index.js');
assert.ok(/`\/\$\{openid\}\/`/.test(erase) || /\/tmp\/\$\{openid\}\//.test(erase),
  'P6: erase must check strict path prefix containing /openid/');

// P7: bookOps add 限制 200 本
const book = read('cloudfunctions/bookOps/index.js');
assert.ok(/>=\s*200/.test(book), 'P7: bookOps must cap books at 200');
assert.ok(/本子数量已达上限/.test(book), 'P7: bookOps must reject with user-facing msg');

// P3: utils/cloud.js 拒绝 local_ oid 调云
const cloudUtil = read('miniprogram/utils/cloud.js');
assert.ok(/\/\^local_\//.test(cloudUtil), 'P3: cloud.js must block local_ oid');
assert.ok(/GUEST_BLOCK/.test(cloudUtil), 'P3: cloud.js should expose guest error code');

// P3: profile.js 不再无脑生 local_ oid
const profile = read('miniprogram/pages/profile/profile.js');
assert.ok(!/oid\s*=\s*'local_'/.test(profile),
  'P3: profile.js should not silently mint local_ oid');
assert.ok(/visitor/.test(profile), 'P3: profile.js must offer visitor mode');

// P1: 隐私版本号
const modal = read('miniprogram/components/privacy-modal/index.js');
assert.ok(/POLICY_VERSION\s*=\s*\d+/.test(modal),
  'P1: privacy-modal must declare POLICY_VERSION');
// P1: home.js 仅首次弹隐私 (不按版本号重弹 — 用户决策)
assert.ok(/!ag\s*\|\|\s*!ag\.v/.test(home), 'P1: home.js must check ag.v existence');
assert.ok(!/ag\.v\s*<\s*POLICY_VERSION/.test(home),
  'P1: home.js must NOT re-prompt on version bump (user decision)');

// P2: 14 岁监护人流程
assert.ok(/ageGroup/.test(modal), 'P2: privacy-modal must capture ageGroup');
assert.ok(/guardianConfirmed/.test(modal), 'P2: privacy-modal must have guardian checkbox');
const modalWxml = read('miniprogram/components/privacy-modal/index.wxml');
assert.ok(/14 周岁/.test(modalWxml) || /14周岁/.test(modalWxml),
  'P2: privacy-modal wxml must mention age threshold');
assert.ok(/监护人/.test(modalWxml), 'P2: privacy-modal wxml must mention guardian');

// P11: 拍照页他人隐私提示
const shootWxml = read('miniprogram/pages/shoot/shoot.wxml');
assert.ok(/privacy-tip/.test(shootWxml), 'P11: shoot must show privacy-tip block');
assert.ok(/请勿上传含他人/.test(shootWxml),
  'P11: shoot privacy tip must include explicit warning');

console.log('M batch (multi-perspective audit) ok');
