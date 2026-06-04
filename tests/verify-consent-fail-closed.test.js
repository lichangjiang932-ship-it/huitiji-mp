// tests/verify-consent-fail-closed.test.js
// 产品决策变更：用户使用 AI 零打扰。删除全部未成年人交互与 AI 授权开关，
// 成年默认放行。verifyConsent 不再读 users / 不再按 minor+aiConsent 拒绝，恒返回 null。
// VIP / quota / 域名守卫等其他闸门不受影响（各自独立测试覆盖）。
const assert = require('assert');
const Module = require('module');

function patchRequire(stubMap) {
  const original = Module.prototype.require;
  Module.prototype.require = function (id) {
    if (Object.prototype.hasOwnProperty.call(stubMap, id)) return stubMap[id];
    return original.apply(this, arguments);
  };
  return () => { Module.prototype.require = original; };
}

const state = { users: {} };

function makeDb() {
  function chain(name, q) {
    const filtered = Object.values(state[name] || {}).filter(it => {
      for (const k in q) { if (it[k] !== q[k]) return false; }
      return true;
    });
    const c = { field: () => c, limit: () => ({ get: () => Promise.resolve({ data: filtered }) }), get: () => Promise.resolve({ data: filtered }) };
    return c;
  }
  return {
    command: { inc: (n) => ({ __op: 'inc', n }) },
    serverDate() { return new Date(); },
    collection(name) { return { where(q) { return chain(name, q); } }; },
  };
}

const cloudStub = {
  DYNAMIC_CURRENT_ENV: 'test',
  init() {},
  getWXContext() { return { OPENID: 'oTEST' }; },
  database() { return makeDb(); },
};

const restore = patchRequire({
  'wx-server-sdk': cloudStub,
  'node-fetch': () => Promise.reject(new Error('no network in unit test')),
});
delete require.cache[require.resolve('../cloudfunctions/aiAnalyzeWrong/index.js')];
const ai = require('../cloudfunctions/aiAnalyzeWrong/index.js');

function setUser(u) { state.users = u ? { u1: Object.assign({ _id: 'u1', _openid: 'oTEST' }, u) } : {}; }

(async () => {
  try {
    assert.strictEqual(typeof ai._verifyConsent, 'function', '_verifyConsent must be exported for testing');

    // 零打扰：任何用户（含历史 minor 标记）一律放行
    setUser({ ageGroup: 'minor', aiConsent: false });
    assert.strictEqual(await ai._verifyConsent('oTEST'), null, 'minor no longer gated — always allowed');

    setUser({ ageGroup: 'minor' });
    assert.strictEqual(await ai._verifyConsent('oTEST'), null, 'minor undefined consent allowed');

    setUser({ ageGroup: 'adult' });
    assert.strictEqual(await ai._verifyConsent('oTEST'), null, 'adult always allowed');

    setUser(null);
    assert.strictEqual(await ai._verifyConsent('oTEST'), null, 'no user doc allowed');

    console.log('verify-consent-fail-closed ok');
    restore();
  } catch (e) { restore(); throw e; }
})().catch(e => { console.error(e); process.exit(1); });
