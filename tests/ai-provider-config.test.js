// ai-provider-config.test.js
// 讲题配置只读取截图中的 DeepSeek 环境变量，旧 provider 不得改变选型。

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
    'DEEPSEEK_PROVIDER', 'AI_PROVIDER', 'CLOUDBASE_ENV', 'NODE_ENV'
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
  DEEPSEEK_BASE_URL: 'https://api.deepseek.com/v1',
  DEEPSEEK_MODEL: 'deepseek-v4-flash-vision-exp',
  DEEPSEEK_PROVIDER: 'deepseek',
  CLOUDBASE_ENV: 'cloud1-test',
  AI_PROVIDER: 'ignored-legacy-provider',
  OPENAI_BASE_URL: 'https://api.openai.com/v1'
});

assert.ok(ai._AI_CONFIG, 'aiAnalyzeWrong should expose AI config for tests');
assert.strictEqual(ai._AI_CONFIG.API_KEY, 'tokenhub-key');
assert.strictEqual(ai._AI_CONFIG.BASE_URL, 'https://api.deepseek.com/v1',
  '必须原样沿用既有 DEEPSEEK_BASE_URL，换模型不得改 URL');
assert.strictEqual(ai._AI_CONFIG.MODEL, 'deepseek-v4-flash-vision-exp');
assert.strictEqual(ai._AI_CONFIG.PROVIDER, 'deepseek', '必须读取 DEEPSEEK_PROVIDER');
assert.strictEqual(ai._isAllowedBaseUrl(ai._AI_CONFIG.BASE_URL), true);

const badModel = loadAIWithEnv({
  DEEPSEEK_API_KEY: 'test-key',
  DEEPSEEK_BASE_URL: 'https://api.deepseek.com/v1',
  DEEPSEEK_MODEL: 'another-model',
  DEEPSEEK_PROVIDER: 'deepseek'
});
assert.strictEqual(badModel._AI_CONFIG.MODEL, 'another-model', '应读取云函数中的 DEEPSEEK_MODEL');

badModel.main({}).then((result) => {
  assert.strictEqual(result.ok, false);
  assert.strictEqual(result.code, 'ai_model_mismatch', '错误模型必须在调用上游前被拒绝');
  console.log('ai provider config ok');
}).catch((error) => {
  process.nextTick(() => { throw error; });
});
