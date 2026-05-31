// tests/verify-consent-fail-closed.test.js
// P1: 未成年人第三方 AI 授权闸门必须 fail-closed。
// 旧写法 `aiConsent === false` 在 undefined/null（老用户/未写字段）时 fall-through 放行，
// 等于绕过监护人授权。改为 `aiConsent !== true`：minor 缺真值一律拒。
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

    // minor + aiConsent === true → 放行
    setUser({ ageGroup: 'minor', aiConsent: true });
    assert.strictEqual(await ai._verifyConsent('oTEST'), null, 'minor with explicit consent allowed');

    // minor + aiConsent === false → 拒
    setUser({ ageGroup: 'minor', aiConsent: false });
    let r = await ai._verifyConsent('oTEST');
    assert.ok(r && r.ok === false && r.code === 'ai_consent_required', 'minor false rejected');

    // minor + aiConsent undefined（未写字段）→ 拒（核心修复点）
    setUser({ ageGroup: 'minor' });
    r = await ai._verifyConsent('oTEST');
    assert.ok(r && r.ok === false && r.code === 'ai_consent_required', 'minor undefined must be rejected (fail-closed)');

    // minor + aiConsent null → 拒
    setUser({ ageGroup: 'minor', aiConsent: null });
    r = await ai._verifyConsent('oTEST');
    assert.ok(r && r.ok === false && r.code === 'ai_consent_required', 'minor null must be rejected');

    // 成人不受闸门约束（aiConsent 缺失也放行）
    setUser({ ageGroup: 'adult' });
    assert.strictEqual(await ai._verifyConsent('oTEST'), null, 'adult always allowed');

    console.log('verify-consent-fail-closed ok');
    restore();
  } catch (e) { restore(); throw e; }
})().catch(e => { console.error(e); process.exit(1); });
