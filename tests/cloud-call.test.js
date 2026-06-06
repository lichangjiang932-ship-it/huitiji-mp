
const assert = require('assert');

global.getApp = () => ({ globalData: { cloudReady: true, privacyAgreed: true } });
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
  const r = await C.call('demoFn', { a: 1 });
  assert.deepStrictEqual(r, { ok: true, name: 'demoFn', data: { a: 1 } });
  const raw = await C.callRaw('demoFn', { b: 2 });
  assert.deepStrictEqual(raw, { result: { ok: true, name: 'demoFn', data: { b: 2 } } });
  console.log('cloud call ok');
})().catch(err => {
  console.error(err);
  process.exit(1);
});
