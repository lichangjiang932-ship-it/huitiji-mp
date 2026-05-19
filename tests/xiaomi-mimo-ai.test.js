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
assert.ok(src.includes('mimo-v2.5'), 'default Xiaomi model should be mimo-v2.5');
assert.ok(!src.includes('ocrText'), 'aiAnalyzeWrong should not use OCR text when Xiaomi direct-image mode is required');
assert.ok(src.includes('不走 OCR'), 'image unsupported error should clearly state no OCR fallback');
assert.ok(src.includes('response_format') && src.includes('delete retryPayload.response_format'), 'aiAnalyzeWrong should retry when response_format is unsupported');
console.log('xiaomi mimo compatibility ok');
