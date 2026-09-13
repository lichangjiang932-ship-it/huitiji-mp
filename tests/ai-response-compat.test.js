const assert = require('assert');
const Module = require('module');

const originalLoad = Module._load;
let fetchImpl = async () => { throw new Error('not called'); };
Module._load = function(request, parent, isMain) {
  if (request === 'wx-server-sdk') {
    return {
      DYNAMIC_CURRENT_ENV: 'test',
      init() {},
      getWXContext() { return { OPENID: 'test-openid' }; },
      database() {
        return {
          command: {},
          serverDate() { return new Date(); },
          collection() { return {}; }
        };
      }
    };
  }
  if (request === 'node-fetch') return (...args) => fetchImpl(...args);
  return originalLoad.call(this, request, parent, isMain);
};

delete require.cache[require.resolve('../cloudfunctions/aiAnalyzeWrong/index.js')];
const ai = require('../cloudfunctions/aiAnalyzeWrong/index.js');
Module._load = originalLoad;

const json = '{"answer":"42"}';
for (const body of [
  { text: json },
  { choices: [{ message: { content: json } }] },
  { data: { output_text: json } },
  { result: { message: { content: json } } },
  { output: [{ content: [{ type: 'output_text', text: json }] }] },
  { data: { answer: '42' } }
]) {
  assert.strictEqual(ai._extractModelContent(body), json);
}
assert.strictEqual(ai._extractModelContent({ data: { usage: { total_tokens: 1 } } }), '');
assert.strictEqual(ai._extractModelContent({
  choices: [{ message: { reasoning_content: 'internal chain of thought', content: '' } }]
}), '', '思考内容不得被当作最终答案');
assert.strictEqual(ai._extractModelContent({
  choices: [{ message: { reasoning_content: 'internal chain of thought', content: json } }]
}), json, '最终 content 必须优先于思考内容');
assert.strictEqual(ai._extractModelContent({
  output: [{ type: 'reasoning', text: 'internal chain of thought' }]
}), '', 'reasoning 文本块不得被当作最终答案');
// 2026-09-13 生产事故回归：官方 API 思考型模型 max_tokens 内没写完推理、正文为空时，
// choice 信封（index/logprobs/finish_reason 不在旧白名单）被整体序列化成「正文」→
// 垃圾 JSON 走到 ai_no_answer 且跳过空响应重试（线上 keys=index,message,logprobs,finish_reason）。
assert.strictEqual(ai._extractModelContent({
  choices: [{ index: 0, message: { role: 'assistant', content: '' }, logprobs: null, finish_reason: 'length' }]
}), '', 'choice 信封即使带 index/logprobs 也不得被序列化成正文');
assert.strictEqual(ai._extractModelContent({
  choices: [{ index: 0, message: { role: 'assistant', content: json }, logprobs: null, finish_reason: 'stop' }]
}), json, '真实 content 与信封元数据共存时必须优先取 content');

function okResponse(body) {
  return {
    ok: true,
    status: 200,
    json: async () => body,
    text: async () => JSON.stringify(body)
  };
}

const config = { PROVIDER: 'deepseek', MODEL: 'deepseek-flash' };
const payload = { messages: [], response_format: { type: 'json_object' } };

const dataUri = 'data:image/jpeg;base64,/9j/AA==';
assert.deepStrictEqual(ai._imageUrlContentBlock(dataUri), {
  type: 'image_url',
  image_url: { url: dataUri }
}, '视觉请求必须使用 DeepSeek 官方 Chat Completions image_url 结构');
assert.strictEqual(ai._isImageInputUnsupported(
  '{"error":{"message":"This model does not support image"}}'
), true, '官方的模型无视觉能力错误应准确识别');
assert.strictEqual(ai._isImageInputUnsupported(
  '{"error":{"message":"Invalid image_url: unsupported image format"}}'
), false, '图片格式错误不得误报为模型无视觉能力');

(async () => {
  fetchImpl = async (_url, options) => ({
    ok: true,
    status: 200,
    // 模拟网关已返回响应头，但模型正文迟迟没有生成完。
    text: () => new Promise((_resolve, reject) => {
      options.signal.addEventListener('abort', () => {
        const error = new Error('response body aborted');
        error.name = 'AbortError';
        reject(error);
      });
    })
  });
  const bodyTimeoutStartedAt = Date.now();
  await assert.rejects(
    ai._callChatCompletions(
      payload,
      { API_KEY: 'test-key', BASE_URL: 'https://example.invalid/v1', PROVIDER: 'deepseek' },
      25
    ),
    (error) => error && error.name === 'AbortError'
  );
  assert.ok(Date.now() - bodyTimeoutStartedAt < 500,
    '收到响应头后，读取模型正文仍必须受 AbortController 超时约束');

  const hardTimeoutStartedAt = Date.now();
  const hardTimeoutValue = await ai._raceWithHardTimeout(
    () => new Promise(() => {}),
    25,
    { ok: false, code: 'ai_timeout' }
  );
  assert.strictEqual(hardTimeoutValue.code, 'ai_timeout');
  assert.ok(Date.now() - hardTimeoutStartedAt < 500,
    '即使模型 Promise 永不返回，外层硬截止也必须及时结束');

  const stuckRequestStartedAt = Date.now();
  const stuckRequest = await ai._callJsonModel(
    config,
    payload,
    Date.now() + 6_050,
    () => new Promise(() => {}),
    500
  );
  assert.strictEqual(stuckRequest.code, 'ai_timeout');
  assert.ok(Date.now() - stuckRequestStartedAt < 500,
    'requester 永不返回时，模型调用层也必须按绝对截止时间结束');

  let calls = 0;
  let retryPayload;
  const recovered = await ai._callJsonModel(
    config,
    payload,
    Date.now() + 20_000,
    async (requestPayload) => {
      calls += 1;
      if (calls === 2) retryPayload = requestPayload;
      return okResponse(calls === 1 ? { choices: [{ message: { content: '   ' } }] } : { data: { output_text: json } });
    }
  );
  assert.strictEqual(calls, 2, '首次空响应时应在截止时间内只重试一次');
  assert.strictEqual(retryPayload.response_format, undefined, '空响应重试应降级关闭 JSON 模式');
  assert.strictEqual(recovered.ok, true);
  assert.strictEqual(recovered.parsed.answer, '42');

  calls = 0;
  const noBudget = await ai._callJsonModel(
    config,
    payload,
    Date.now() + 8_000,
    async () => {
      calls += 1;
      return okResponse({ choices: [{ message: { content: '' } }] });
    }
  );
  assert.strictEqual(calls, 1, '剩余时间不足时不应发起空响应重试');
  assert.strictEqual(noBudget.code, 'ai_bad_response');

  calls = 0;
  const stillEmpty = await ai._callJsonModel(
    config,
    payload,
    Date.now() + 20_000,
    async () => {
      calls += 1;
      return okResponse({ data: { output_text: '   ' } });
    }
  );
  assert.strictEqual(calls, 2, '连续空响应时只能重试一次');
  assert.strictEqual(stillEmpty.code, 'ai_bad_response');

  // 2026-09-13 生产事故回归：思考型模型把 token 花在 reasoning_content 上 → 正文空 +
  // finish_reason=length。空 choice 信封必须走「空响应重试」（而非被序列化成正文），
  // 且重试时翻倍 max_tokens（同预算原样重试必然还是空）。
  calls = 0;
  let lastPayload;
  const envelope = await ai._callJsonModel(
    config,
    { messages: [], max_tokens: 4000 },
    Date.now() + 20_000,
    async (requestPayload) => {
      calls += 1;
      lastPayload = requestPayload;
      return okResponse({
        choices: [{ index: 0, message: { role: 'assistant', content: '' }, logprobs: null, finish_reason: 'length' }]
      });
    },
    9_000
  );
  assert.strictEqual(calls, 2, '空 choice 信封必须触发空响应重试');
  assert.strictEqual(lastPayload.max_tokens, 8000, '空正文重试应翻倍 max_tokens 给思考留翻盘空间');
  assert.strictEqual(envelope.code, 'ai_bad_response');

  console.log('AI response compatibility ok');
})().catch((error) => {
  console.error(error);
  process.exit(1);
});
