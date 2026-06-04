
const assert = require('assert');

const app = { globalData: { cloudReady: true, privacyAgreed: false } };
global.getApp = () => app;
global.wx = {
  cloud: {
    database: () => ({ command: {} }),
    callFunction: async ({ name, data }) => ({ result: { ok: true, name, data } })
  },
  getStorageSync: () => [],
  setStorageSync: () => {}
};

const C = require('../miniprogram/utils/cloud.js');

(async () => {
  await assert.rejects(
    () => C.call('demoFn', { blocked: true }),
    (err) => err && err.code === 'privacy_required',
    'cloud calls should be blocked before current privacy consent'
  );
  app.globalData.privacyAgreed = true;
  const r = await C.call('demoFn', { a: 1 });
  assert.deepStrictEqual(r, { ok: true, name: 'demoFn', data: { a: 1 } });
  const raw = await C.callRaw('demoFn', { b: 2 });
  assert.deepStrictEqual(raw, { result: { ok: true, name: 'demoFn', data: { b: 2 } } });
  console.log('cloud call ok');
})().catch(err => {
  console.error(err);
  process.exit(1);
});
