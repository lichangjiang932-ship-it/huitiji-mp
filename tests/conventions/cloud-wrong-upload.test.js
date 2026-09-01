const assert = require('assert');
const fs = require('fs');
const path = require('path');
const read = (p) => fs.readFileSync(path.join(__dirname, '../..', p), 'utf8');

const preview = read('miniprogram/pages/preview/preview.js');
assert.ok(!/wx\.setStorageSync\('wrongList'/.test(preview),
  'preview save failure must not pretend success by saving wrongs only locally');
assert.ok(/保存失败/.test(preview) && /云端/.test(preview),
  'preview save failure should tell user cloud save failed');

const cloudUtil = read('miniprogram/utils/cloud.js');
assert.ok(/if \(!oid\)[\s\S]{0,220}throw/.test(cloudUtil),
  'uploadImage should require openid before uploading user wrong images');
assert.ok(/云登录未完成|重新登录|云端/.test(cloudUtil),
  'uploadImage openid failure should be user-facing');

console.log('cloud wrong upload enforced ok');
