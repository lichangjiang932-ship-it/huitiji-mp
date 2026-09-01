// cloudbase-ai-provider.test.js
// CloudBase AI provider must use @cloudbase/node-sdk generateText, because
// 未配置 API Key 时，CloudBase AI SDK 仍必须使用唯一的 Vision 模型。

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

const calls = [];
const restore = patchRequire({
  'wx-server-sdk': {
    DYNAMIC_CURRENT_ENV: 'test-env',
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
  'node-fetch': () => {
    throw new Error('cloudbase-ai provider should not call fetch');
  },
  '@cloudbase/node-sdk': {
    init(options) {
      calls.push({ type: 'init', options });
      return {
        ai() {
          return {
            createModel(name) {
              calls.push({ type: 'createModel', name });
              return {
                async generateText(payload) {
                  calls.push({ type: 'generateText', payload });
                  return { data: { output_text: '{"ok":true}' }, usage: { total_tokens: 7 } };
                }
              };
            }
          };
        }
      };
    }
  }
});

const old = {};
[
  'DEEPSEEK_PROVIDER', 'AI_PROVIDER', 'CLOUDBASE_ENV',
  'DEEPSEEK_API_KEY', 'DEEPSEEK_BASE_URL', 'DEEPSEEK_MODEL',
  'OPENAI_API_KEY', 'OPENAI_BASE_URL', 'OPENAI_MODEL',
  'XIAOMI_MIMO_API_KEY', 'XIAOMI_MIMO_BASE_URL', 'XIAOMI_MIMO_MODEL'
].forEach((k) => {
  old[k] = process.env[k];
  delete process.env[k];
});

process.env.DEEPSEEK_PROVIDER = 'cloudbase-ai';
process.env.CLOUDBASE_ENV = 'cloud1-test';
process.env.DEEPSEEK_MODEL = 'deepseek-v4-flash-vision-exp';

delete require.cache[require.resolve('../cloudfunctions/aiAnalyzeWrong/index.js')];
const ai = require('../cloudfunctions/aiAnalyzeWrong/index.js');

(async () => {
  try {
    assert.ok(ai._callChatCompletions, 'callChatCompletions should be exported for provider tests');
    assert.strictEqual(ai._isAIAuthConfigured(), true, 'cloudbase-ai should use env credentials, not require API_KEY');
    const resp = await ai._callChatCompletions({
      model: 'deepseek-v4-flash-vision-exp',
      messages: [
        {
          role: 'user',
          content: [
            { type: 'image_url', image_url: { url: 'data:image/jpeg;base64,xx' } },
            { type: 'text', text: 'describe' }
          ]
        }
      ]
    });
    assert.strictEqual(resp.ok, true);
    const body = await resp.json();
    assert.strictEqual(body.choices[0].message.content, '{"ok":true}');
    assert.deepStrictEqual(body.usage, { total_tokens: 7 });
    assert.strictEqual(calls[0].options.env, 'cloud1-test');
    assert.strictEqual(calls.some(c => c.type === 'createModel' && c.name === 'cloudbase'), true);
    const gen = calls.find(c => c.type === 'generateText');
    assert.strictEqual(gen.payload.model, 'deepseek-v4-flash-vision-exp');
    assert.strictEqual(gen.payload.messages[0].content[0].type, 'image_url');
    console.log('cloudbase ai provider ok');
  } finally {
    restore();
    Object.keys(old).forEach((k) => {
      if (old[k] === undefined) delete process.env[k];
      else process.env[k] = old[k];
    });
  }
})().catch((e) => { console.error(e); process.exit(1); });
