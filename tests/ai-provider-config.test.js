// ai-provider-config.test.js
// Provider env vars must be selected as a coherent set. A leftover
// OPENAI_BASE_URL must not poison a Tencent/DeepSeek TokenHub setup.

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

function loadAIWithEnv(envPatch) {
  const keys = [
    'DEEPSEEK_API_KEY', 'DEEPSEEK_BASE_URL', 'DEEPSEEK_MODEL',
    'OPENAI_API_KEY', 'OPENAI_BASE_URL', 'OPENAI_MODEL',
    'XIAOMI_MIMO_API_KEY', 'XIAOMI_MIMO_BASE_URL', 'XIAOMI_MIMO_MODEL',
    'AI_PROVIDER', 'NODE_ENV'
  ];
  const old = {};
  keys.forEach((k) => {
    old[k] = process.env[k];
    delete process.env[k];
  });
  Object.assign(process.env, envPatch);

  const restoreRequire = patchRequire({
    'wx-server-sdk': {
      DYNAMIC_CURRENT_ENV: 'test',
      init() {},
      getWXContext() { return { OPENID: 'oTEST' }; },
      database() {
        return {
          command: {},
          serverDate() { return new Date(); },
          collection() { return {}; }
        };
      }
    },
    'node-fetch': () => Promise.reject(new Error('should not hit network'))
  });

  delete require.cache[require.resolve('../cloudfunctions/aiAnalyzeWrong/index.js')];
  try {
    return require('../cloudfunctions/aiAnalyzeWrong/index.js');
  } finally {
    restoreRequire();
    keys.forEach((k) => {
      if (old[k] === undefined) delete process.env[k];
      else process.env[k] = old[k];
    });
  }
}

const ai = loadAIWithEnv({
  DEEPSEEK_API_KEY: 'tokenhub-key',
  OPENAI_BASE_URL: 'https://api.openai.com/v1'
});

assert.ok(ai._AI_CONFIG, 'aiAnalyzeWrong should expose AI config for tests');
assert.strictEqual(ai._AI_CONFIG.API_KEY, 'tokenhub-key');
assert.strictEqual(ai._AI_CONFIG.BASE_URL, 'https://tokenhub.tencentmaas.com/v1');
assert.strictEqual(ai._AI_CONFIG.MODEL, 'deepseek-v4-pro');
assert.strictEqual(ai._isAllowedBaseUrl(ai._AI_CONFIG.BASE_URL), true);

console.log('ai provider config ok');
