const assert = require('assert');
const fs = require('fs');
const path = require('path');

const src = fs.readFileSync(path.join(__dirname, '../../cloudfunctions/aiAnalyzeWrong/index.js'), 'utf8');
assert.ok(src.includes("const REQUIRED_DEEPSEEK_MODEL = 'deepseek-v4-flash-vision-exp'"),
  '唯一讲题模型必须限制为 deepseek-v4-flash-vision-exp');
assert.ok(!src.includes('XIAOMI_MIMO_API_KEY') && !src.includes('OPENAI_API_KEY'),
  '讲题配置不得再读取 MiMo/OpenAI 环境变量');
assert.ok(src.includes('image_url'), 'DeepSeek Vision 必须接收题图');
assert.ok(src.includes('DEEPSEEK_API_KEY') && src.includes('DEEPSEEK_BASE_URL'),
  '只允许 DeepSeek 环境变量');
assert.ok(src.includes('env.DEEPSEEK_MODEL') && src.includes('env.DEEPSEEK_PROVIDER'),
  '必须读取云函数配置的 DEEPSEEK_MODEL / DEEPSEEK_PROVIDER');
console.log('deepseek vision only config ok');
