const assert = require('assert');
const fs = require('fs');
const path = require('path');

const src = fs.readFileSync(path.join(__dirname, '../cloudfunctions/aiAnalyzeWrong/index.js'), 'utf8');
assert.ok(src.includes('XIAOMI_MIMO_API_KEY'), 'aiAnalyzeWrong should support XIAOMI_MIMO_API_KEY');
assert.ok(src.includes('XIAOMI_MIMO_BASE_URL'), 'aiAnalyzeWrong should support XIAOMI_MIMO_BASE_URL');
assert.ok(src.includes('XIAOMI_MIMO_MODEL'), 'aiAnalyzeWrong should support XIAOMI_MIMO_MODEL');
assert.ok(/['"]api-key['"]\s*:\s*API_KEY/.test(src), 'aiAnalyzeWrong should send Xiaomi api-key header');
assert.ok(src.includes('Authorization'), 'aiAnalyzeWrong should keep Bearer header for OpenAI-compatible providers');
assert.ok(src.includes('plan'), 'aiAnalyzeWrong should request and return study plan');
// 默认 provider 已切到 DeepSeek（解题正确率高）；XIAOMI_MIMO_* 仍作兼容回退（见上 6-8 行）
assert.ok(src.includes('deepseek-v4-pro'), 'default model should be deepseek-v4-pro');
assert.ok(src.includes('DEEPSEEK_API_KEY') && src.includes('DEEPSEEK_BASE_URL') && src.includes('DEEPSEEK_MODEL'),
  'should support DEEPSEEK_* env vars');
assert.ok(src.includes('deepseek.com'), 'deepseek.com should be whitelisted');
assert.ok(src.includes('ocrText'), 'aiAnalyzeWrong should return ocrText extracted by the AI vision model');
assert.ok(src.includes('不走 OCR'), 'image unsupported error should clearly state no OCR fallback');
assert.ok(src.includes('response_format') && src.includes('delete retryPayload.response_format'), 'aiAnalyzeWrong should retry when response_format is unsupported');
console.log('ai provider config (deepseek 默认 + xiaomi 兼容) ok');
