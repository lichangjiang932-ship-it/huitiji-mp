// Batch F-α 性能优化测试
const assert = require('assert');
const fs = require('fs');
const path = require('path');

function read(p) { return fs.readFileSync(path.join(__dirname, '../..', p), 'utf8'); }

// F3: image-cache 改异步 + 内存层
const ic = read('miniprogram/utils/image-cache.js');
assert.ok(/_mem/.test(ic) && /(setTimeout|debounce)/.test(ic) && /wx\.setStorage\b/.test(ic),
  'image-cache should batch flush asynchronously');
assert.ok(!/wx\.setStorageSync\(CACHE_KEY/.test(ic),
  'image-cache should not use sync setStorage on every set');

// F4 + F5: vip-cache 5min TTL + 不阻塞 + 支付清缓存
const vc = read('miniprogram/utils/vip-cache.js');
assert.ok(/5 \* 60 \* 1000/.test(vc) && /getVipQuick/.test(vc),
  'vip-cache should expose getVipQuick with 5min TTL');

const home = read('miniprogram/pages/home/home.js');
const prof = read('miniprogram/pages/profile/profile.js');
const vp   = read('miniprogram/packageMore/vip-privilege/vip-privilege.js');
const vip  = read('miniprogram/packageMore/vip/vip.js');
[home, prof, vp].forEach((s, i) => {
  assert.ok(/VipCache\.getVipQuick/.test(s), `page ${i} should use VipCache.getVipQuick`);
});
assert.ok(/VipCache\.clearVipCache/.test(vip), 'vip.pay should clear vip cache on success');

console.log('F-α perf ok');
