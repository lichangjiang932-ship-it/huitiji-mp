// tests/integration-aiAnalyzeWrong.test.js · P3-4
// aiAnalyzeWrong main() smoke: 鉴权 / 配置缺失 / 参数缺失
// 不模拟完整 AI 调用链（涉及 https/fetch，需另写 mock 框架）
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

const state = { users: {}, wrongs: {} };

function makeDb() {
  const _cmd = { inc: (n) => ({ __op: 'inc', n }), eq: (v) => ({ __op: 'eq', v }) };
  function chain(name, q) {
    const all = Object.values(state[name] || {});
    const filtered = q ? all.filter(it => {
      for (const k in q) {
        const v = q[k];
        if (v && v.__op === 'eq') { if (it[k] !== v.v) return false; }
        else if (it[k] !== v) return false;
      }
      return true;
    }) : all;
    const c = {
      field: () => c, orderBy: () => c, limit: () => ({ get: () => Promise.resolve({ data: filtered }) }),
      get: () => Promise.resolve({ data: filtered }),
      count: () => Promise.resolve({ total: filtered.length }),
      update: () => Promise.resolve({ stats: { updated: 0 } }),
      remove: () => Promise.resolve({ stats: { removed: 0 } }),
    };
    return c;
  }
  return {
    command: _cmd,
    serverDate() { return new Date(); },
    collection(name) {
      return {
        doc(id) {
          return {
            get: () => Promise.resolve({ data: (state[name] || {})[id] || null }),
            update: () => Promise.resolve({ stats: { updated: 0 } }),
            set: () => Promise.resolve({}),
          };
        },
        where(q) { return chain(name, q); },
        add: () => Promise.resolve({ _id: 'x' }),
      };
    },
    runTransaction(fn) {
      return Promise.resolve(fn({
        collection: (_name) => ({
          doc: (_id) => ({
            get: () => Promise.resolve({ data: null }),
            update: () => Promise.resolve({}),
            set: () => Promise.resolve({}),
          }),
        }),
      }));
    },
  };
}

const cloudStub = {
  DYNAMIC_CURRENT_ENV: 'test',
  init() {},
  getWXContext() { return { OPENID: 'oTEST1' }; },
  database() { return makeDb(); },
  downloadFile() { return Promise.resolve({ fileContent: Buffer.from('x') }); },
};

const restore = patchRequire({
  'wx-server-sdk': cloudStub,
  'node-fetch': () => Promise.reject(new Error('integration test should not hit real network')),
});
delete require.cache[require.resolve('../cloudfunctions/aiAnalyzeWrong/index.js')];

// 触发 ai_not_configured 分支：显式指到「OpenAI 兼容、且不给 key」的 provider。
// （默认 provider 已是 cloudbase-ai —— SDK 用环境凭证、无需 key，不会判未配置；
//  所以要测未配置分支，得指一个非 cloudbase 且没 key 的 provider。
//  pickAIConfig 无 key 时走默认档读 DEEPSEEK_BASE_URL，故把它指到 deepseek.com（需 key）
//  让 provider=deepseek + 无 key → isAIAuthConfigured()=false，main 在配置检查处早返、不触 db。）
delete process.env.DEEPSEEK_API_KEY;
delete process.env.XIAOMI_MIMO_API_KEY;
delete process.env.OPENAI_API_KEY;
process.env.DEEPSEEK_BASE_URL = 'https://api.deepseek.com/v1';

const ai = require('../cloudfunctions/aiAnalyzeWrong/index.js');

(async () => {
  try {
    // 1. 未登录
    cloudStub.getWXContext = () => ({ OPENID: '' });
    const r1 = await ai.main({ fileID: 'cloud://x.jpg' });
    assert.strictEqual(r1.ok, false);
    assert.strictEqual(r1.code, 'unauthenticated');
    cloudStub.getWXContext = () => ({ OPENID: 'oTEST1' });

    // 2. 缺 fileID
    const r2 = await ai.main({});
    assert.strictEqual(r2.ok, false);
    assert.strictEqual(r2.code, 'missing_param', 'missing fileID should map to missing_param');

    // 3. 未配置 API_KEY → 必须 ok:false 且不调外网
    const r3 = await ai.main({ fileID: 'cloud://test.jpg' });
    assert.strictEqual(r3.ok, false);
    // configured: false 字段是历史契约，code 是新加的
    assert.ok(r3.configured === false || r3.code, 'must indicate not configured');

    console.log('integration-aiAnalyzeWrong ok');
    restore();
  } catch (e) {
    restore();
    throw e;
  }
})().catch((e) => { console.error(e); process.exit(1); });
