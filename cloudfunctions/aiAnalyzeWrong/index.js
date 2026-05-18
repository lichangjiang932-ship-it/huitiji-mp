// aiAnalyzeWrong: DeepSeek 解析错题 (基于 OCR 文本, DeepSeek 暂不支持 vision)
// 入参: { fileID, ocrText?, hint? }
// 出参: { ok, title, subject, knowledge[], answer, explain, steps[] }
const cloud = require('wx-server-sdk');
cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV });

const API_KEY = process.env.DEEPSEEK_API_KEY || process.env.OPENAI_API_KEY || '';
const BASE_URL = process.env.DEEPSEEK_BASE_URL || 'https://api.deepseek.com';
const MODEL = process.env.DEEPSEEK_MODEL || 'deepseek-chat';

const SYSTEM_PROMPT = `你是中小学错题辅导老师。给你一道错题的 OCR 文本(可能有识别错误,自行纠正),你要:
1. 准确读题
2. 判断学科 / 知识点
3. 给出标准答案
4. 用孩子能懂的语言一步步讲解
5. 严格输出 JSON, 不要 markdown 围栏, 不要任何 JSON 以外的话

JSON 结构:
{
  "title": "题目简短摘要 (≤20 字, 作为错题标题)",
  "subject": "语文/数学/英语/物理/化学/生物/政治/历史/地理/其他",
  "knowledge": ["知识点1", "知识点2"],
  "answer": "标准答案",
  "explain": "解题思路一段话",
  "steps": ["第1步", "第2步", "第3步"]
}`;

async function callDeepSeek(messages) {
  const resp = await fetch(`${BASE_URL}/chat/completions`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'Authorization': `Bearer ${API_KEY}`
    },
    body: JSON.stringify({
      model: MODEL,
      messages,
      response_format: { type: 'json_object' },
      temperature: 0.2,
      max_tokens: 1024
    })
  });
  if (!resp.ok) {
    const t = await resp.text();
    const err = new Error(`DeepSeek ${resp.status}: ${t.slice(0, 200)}`);
    err.status = resp.status;
    throw err;
  }
  return resp.json();
}

exports.main = async (event) => {
  const { fileID, hint = '' } = event;
  let ocrText = event.ocrText || '';

  if (!API_KEY) {
    return { ok: false, msg: '云函数未配 DEEPSEEK_API_KEY, 在 cloudfunctions/aiAnalyzeWrong/.env 填' };
  }

  // 如果没传 ocrText 但有 fileID, 同步调一次 ocrImage 补
  if (!ocrText && fileID) {
    try {
      const r = await cloud.callFunction({ name: 'ocrImage', data: { fileID } });
      if (r && r.result && r.result.text) ocrText = r.result.text;
    } catch (e) { /* 忽略, 走空文本兜底 */ }
  }

  if (!ocrText) {
    return { ok: false, msg: 'OCR 未识别到文字, DeepSeek 暂不支持图片输入, 请补充题目文字' };
  }

  // 调 DeepSeek
  const userPrompt = [
    'OCR 文本:\n' + ocrText,
    hint ? '用户补充: ' + hint : '',
    '\n请严格输出指定 JSON.'
  ].filter(Boolean).join('\n\n');

  let j;
  try {
    j = await callDeepSeek([
      { role: 'system', content: SYSTEM_PROMPT },
      { role: 'user', content: userPrompt }
    ]);
  } catch (e) {
    return { ok: false, msg: 'DeepSeek 调用失败: ' + e.message };
  }

  const content = j.choices && j.choices[0] && j.choices[0].message && j.choices[0].message.content;
  if (!content) return { ok: false, msg: 'DeepSeek 空响应' };

  let parsed;
  try {
    parsed = JSON.parse(content);
  } catch (e) {
    return { ok: false, msg: 'JSON 解析失败', raw: content.slice(0, 500) };
  }

  return {
    ok: true,
    title: parsed.title || '',
    subject: parsed.subject || '其他',
    knowledge: parsed.knowledge || [],
    answer: parsed.answer || '',
    explain: parsed.explain || '',
    steps: parsed.steps || [],
    usage: j.usage
  };
};
