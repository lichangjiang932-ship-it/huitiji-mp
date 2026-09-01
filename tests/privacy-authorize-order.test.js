// 官方隐私授权失败时不得落本地同意、启云或触发 agreed。
const assert = require('assert');

const oldComponent = global.Component;
const oldGetApp = global.getApp;
const oldWx = global.wx;
let def;
let authCallbacks;
let stored = 0;
let cloudEnabled = 0;
let agreed = 0;
let toast = 0;

global.Component = (v) => { def = v; };
global.getApp = () => ({
  enableCloudAfterPrivacy() { cloudEnabled++; return Promise.resolve(true); }
});
global.wx = {
  requirePrivacyAuthorize(callbacks) { authCallbacks = callbacks; },
  setStorageSync() { stored++; },
  showToast() { toast++; }
};

try {
  delete require.cache[require.resolve('../miniprogram/components/privacy-modal/index.js')];
  require('../miniprogram/components/privacy-modal/index.js');
  const instance = Object.assign({ triggerEvent(name) { if (name === 'agreed') agreed++; } }, def.methods);

  instance.agree();
  assert.ok(authCallbacks, 'agree should request official authorization first');
  assert.strictEqual(stored, 0);
  authCallbacks.fail({ errMsg: 'deny' });
  assert.strictEqual(toast, 1);
  assert.strictEqual(stored, 0);
  assert.strictEqual(cloudEnabled, 0);
  assert.strictEqual(agreed, 0);

  instance.agree();
  authCallbacks.success();
  assert.strictEqual(stored, 1);
  assert.strictEqual(cloudEnabled, 1);
  assert.strictEqual(agreed, 1);
  console.log('privacy authorize order ok');
} finally {
  global.Component = oldComponent;
  global.getApp = oldGetApp;
  global.wx = oldWx;
}
