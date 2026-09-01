// 回归（2026-06-11 公司主体落地）：
//  ① contact.js 运营主体/邮箱已填实，POLICY_VERSION ≥ 5（实质性变更强制老用户重新同意）
//  ② 协议对齐「零打扰」模型：不再承诺"监护人勾选 AI 同意/设置中撤回 AI 授权"
//     （该开关已按 2026-06-04 设计移除），改为"仅主动使用 AI 功能时发送"
//  ③ 第三方清单写实：DeepSeek 官方接口域名，删掉已停用模型
//  ④ 教培敏感词清洗：私教/校外辅导 不再出现在用户可见文案（类目审核风险）
//  ⑤ updateWrong 内容安全覆盖自定义知识点/标签（UGC 口子）
const assert = require('assert');
const fs = require('fs');
const path = require('path');
function read(p) { return fs.readFileSync(path.join(__dirname, '..', p), 'utf8'); }

// ① 主体落地
const CONTACT = require('../miniprogram/utils/contact.js');
assert.ok(!CONTACT.isPlaceholderEntity(CONTACT.ENTITY_NAME), 'ENTITY_NAME 不应再是占位符');
assert.strictEqual(CONTACT.ENTITY_NAME, '苏州市达匠智能科技有限责任公司', '运营主体为营业执照全称');
assert.ok(/@/.test(CONTACT.CONTACT_EMAIL), '客服邮箱已填');
assert.ok(CONTACT.POLICY_VERSION >= 5, '主体落地属实质性变更，POLICY_VERSION 应 ≥ 5');
assert.ok(/^\d{4}-\d{2}-\d{2}$/.test(CONTACT.EFFECTIVE_DATE), 'EFFECTIVE_DATE 格式 YYYY-MM-DD');

// ② 零打扰口径：协议不再承诺已移除的开关
const ag = read('miniprogram/packageHelp/agreement/agreement.js');
assert.ok(!/勾选同意/.test(ag), '协议不应再写"勾选同意"（AI 授权勾选框已移除）');
assert.ok(!/撤回第三方 AI 授权|关闭 AI 授权/.test(ag), '协议不应再承诺"设置中撤回/关闭 AI 授权"（开关不存在）');
assert.ok(/仅当用户主动点击 AI 功能/.test(ag), '协议应写明仅主动使用 AI 功能时发送');
assert.ok(!/需单独同意/.test(ag), '信息清单不应再写"需单独同意"');

// ③ 第三方写实
assert.ok(/深度求索 DeepSeek/.test(ag) && /api\.deepseek\.com/.test(ag),
  '第三方清单应写明 DeepSeek + 官方接口域名');
assert.ok(!/小米 MiMo|api\.xiaomimimo\.com/.test(ag), '第三方清单不得保留已停用的 MiMo');
assert.ok(!/或兼容 OpenAI 协议的国内大模型服务/.test(ag), '删除模糊的兜底表述');
// 用户协议功能列表与现状一致（试卷擦除早已改名试题提取）
assert.ok(!/试卷擦除/.test(ag), '用户协议不应再写已改名的"试卷擦除"');

// ④ 教培敏感词清洗（用户可见文案）
for (const f of ['miniprogram/packageHelp/faq/faq.js', 'miniprogram/packageHelp/tutorial/tutorial.js',
  'miniprogram/pages/wrong/wrong.js', 'miniprogram/packageHelp/agreement/agreement.js']) {
  const src = read(f);
  assert.ok(!/私教/.test(src), `${f} 不应含「私教」`);
  // 注释里允许出现（解释为何改名），但字符串字面量里不允许「校外辅导」
  const noComments = src.replace(/\/\/[^\n]*/g, '');
  assert.ok(!/校外辅导/.test(noComments), `${f} 文案不应含「校外辅导」`);
}

// ⑤ updateWrong 内容安全覆盖数组字段
const uw = read('cloudfunctions/updateWrong/index.js');
assert.ok(/'knowledgePoints','tags'\]/.test(uw.replace(/\s/g, '').replace(/"/g, "'")) ||
  /'aiExplain','knowledgePoints','tags'/.test(uw),
  'checkBlob 应含 knowledgePoints/tags');
assert.ok(/Array\.isArray\(v\)/.test(uw) && /v\.join\('\\n'\)/.test(uw),
  '数组字段应 join 后送审');

console.log('entity-and-compliance (主体落地+零打扰口径+敏感词+UGC送审) ok');
