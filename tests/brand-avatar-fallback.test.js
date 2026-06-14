// 头像兜底字应使用品牌首字「错」（错题匠），避免显示成同音字。
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const BRAND = require('../miniprogram/utils/brand.js');

assert.strictEqual(BRAND.AVATAR_FALLBACK, '错', 'avatar fallback should be 错（错题匠首字）');

for (const file of [
  'miniprogram/pages/profile/profile.wxml',
  'miniprogram/packageMore/profile-edit/profile-edit.wxml'
]) {
  const src = fs.readFileSync(path.join(__dirname, '..', file), 'utf8');
  assert.ok(!/>会<\/text>/.test(src), `${file} should not hard-code 会 as avatar fallback`);
}

console.log('brand avatar fallback ok');
