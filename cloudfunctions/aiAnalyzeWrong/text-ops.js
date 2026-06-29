// text-ops.js: aiAnalyzeWrong 的文本类 AI op（reviewPlan / practice / learningReport）。
// 从 index.js 拆出以缩减主文件体积；同目录文件可直接 require（无需 _shared 同步）。
// 依赖通过 createTextOps(ctx) 注入，复用 index.js 的底层工具/配置，避免循环 require。
module.exports = function createTextOps(ctx) {
  const {
    db, cloud, API_KEY, BASE_URL, MODEL, PROVIDER,
    callChatCompletions, tryParseAIJson,
    cleanString, cleanStringArray, sanitizeHint, normalizeSubject, normalizeQuestionType,
    chargeDailyQuota, assertNotDeleting, RL, isAllowedBaseUrl, verifyConsent
  } = ctx;

// ===== 专属复习方法 · AI 版（op='reviewPlan'）=====
// 复用本文件的 callChatCompletions / verifyConsent / RL / sanitize / 内容安全设施，
// 但走纯文本：云端聚合本人错题摘要 → 让模型生成整体复习方案。
// 独立配额桶 key='review'，不占用单题讲题额度。
const REVIEW_DAILY_LIMIT = Number(process.env.AI_REVIEW_DAILY_LIMIT) || 5;

function buildReviewSystemPrompt(userGrade) {
  const gradeLine = userGrade
    ? `学生当前就读年级：${userGrade}。复习方案的章节、题型、难度、用词都要贴合该年级，不要超纲或低龄化。`
    : '学生年级未知，请按错题内容判断学段，建议尽量通俗、可执行。';
  return `你是经验丰富的中小学学习规划老师。下面给你一名学生的错题统计摘要，请据此制定一份"专属复习方案"，要让学生看完就知道"接下来每天具体做什么"。
${gradeLine}
硬性要求：
1. 紧扣给出的数据（学科分布、薄弱点数量、遗忘情况、高频知识点、错题标题），点名到具体学科和知识点，不要泛泛而谈、不要空话套话。
2. stages 是核心交付物——给出阶段化的可执行计划。每个阶段：label 写"第 X-Y 天｜阶段主题"（不要自己写日期，按天数编号即可）；items 数组每条写清「复习哪个学科的哪些知识点 + 做多少道(或看几道解析) + 用什么方式(看解析→重做→默写/限时自测) + 大约多少分钟」，按由急到缓排序。
3. 数量：goal 1 句话(不超 40 字)；overview 2-3 句；priorities 3-5 条；stages 3-5 个阶段，每阶段 items 2-4 条；plan 5-8 条（兼容字段，把所有阶段的执行步骤平铺一遍）；risks 2-3 条；tips 4-6 条。
4. risks 提醒该生最易出现的复习陷阱（如只看不练、跨学科切换太频繁、薄弱学科被回避等），具体到该生数据。
5. 公式用手机可读纯文本(a/b、√(x)、a^2、Σ(k=0..N))，不要 LaTeX。
严格输出 JSON，不要 markdown 围栏，不要 JSON 以外的任何文字。
重要：字符串值内部如需引用某个词或专有名词，必须使用中文引号「」或『』，严禁使用英文双引号 " （会破坏 JSON 转义）。例如写「轴对称图形」而不是 "轴对称图形"。
JSON 结构:
{
  "goal": "本轮复习总目标，1 句话不超 40 字（如：3 周内把薄弱学科 X 提升到 70%）",
  "overview": "整体诊断 2-3 句：学科分布 + 最薄弱处 + 遗忘风险",
  "priorities": ["优先方向：点名学科/知识点 + 为什么(引用数据) + 具体目标", "..."],
  "stages": [
    { "label": "第 1-2 天｜攻坚最薄弱（含学科名）", "items": ["学科+知识点+题量+方式+用时", "..."] },
    { "label": "第 3-5 天｜系统过题", "items": ["...", "..."] },
    { "label": "第 6-7 天｜限时自测+查漏", "items": ["...", "..."] }
  ],
  "plan": ["第 1 天：xxx", "第 2 天：xxx", "..."],
  "risks": ["针对该生数据的复习陷阱提醒", "..."],
  "tips": ["针对该生薄弱类型的可操作方法(如怎么看解析、怎么整理同类题、怎么自测)", "..."]
}`;
}

// 云端聚合本人错题摘要文本（不依赖前端传值，口径可信、防篡改）
async function buildReviewDigest(openid) {
  const r = await db.collection('wrongs')
    .where({ _openid: openid })
    .field({ subject: true, practiced: true, lastCorrect: true, lastPracticeAt: true, title: true, knowledge: true })
    .orderBy('createdAt', 'desc')
    .limit(500)
    .get()
    .catch(() => ({ data: [] }));
  const list = r.data || [];
  const total = list.length;
  if (!total) return { total: 0, text: '' };

  const bySub = {};
  list.forEach(w => { const s = w.subject || '其他'; bySub[s] = (bySub[s] || 0) + 1; });
  const subLine = Object.entries(bySub).sort((a, b) => b[1] - a[1])
    .map(([s, c]) => `${s} ${c} 道`).join('、');

  const now = Date.now();
  const DAY = 86400 * 1000;
  let never = 0;
  let weak = 0;
  let stale = 0;
  list.forEach(w => {
    const p = w.practiced || 0;
    if (p === 0) never++;
    if (p <= 1 || (p >= 2 && w.lastCorrect === false)) weak++;
    const last = w.lastPracticeAt ? new Date(w.lastPracticeAt).getTime() : 0;
    if (p > 0 && last && now - last > 7 * DAY) stale++;
  });

  const kw = {};
  list.forEach(w => (Array.isArray(w.knowledge) ? w.knowledge : []).forEach(k => {
    const kk = cleanString(k, 30).trim();
    if (kk) kw[kk] = (kw[kk] || 0) + 1;
  }));
  const topKw = Object.entries(kw).sort((a, b) => b[1] - a[1]).slice(0, 8)
    .map(([k, c]) => `${k}(${c})`).join('、');

  const titles = list.slice(0, 15)
    .map(w => sanitizeHint(w.title))
    .filter(Boolean)
    .map(t => '・' + t)
    .join('\n');

  const text = [
    `错题总数：${total} 道`,
    `学科分布：${subLine}`,
    `从未复习：${never} 道；掌握薄弱（练习≤1 次或最近仍做错）：${weak} 道；超 7 天未复习：${stale} 道`,
    topKw ? `高频知识点：${topKw}` : '',
    titles ? `近期错题（部分标题）：\n${titles}` : ''
  ].filter(Boolean).join('\n');

  return { total, text };
}

// 退 review 桶配额（chargeDailyQuota key='review' → docId openid_review_YYYY-MM-DD）
async function refundReviewQuota(openid) {
  if (!openid) return;
  try {
    const today = new Date().toISOString().slice(0, 10);
    const _ = db.command;
    await db.collection('ai_quota').doc(`${openid}_review_${today}`)
      .where({ count: _.gt(0) })
      .update({ data: { count: _.inc(-1), updatedAt: db.serverDate() } })
      .catch(() => {});
  } catch (_) { /* 退配额失败只忽略，不影响主链 */ }
}

async function reviewOutputSecCheck(openid, parsed) {
  const stagesText = Array.isArray(parsed.stages)
    ? parsed.stages.map(s => (s && s.label ? s.label + '\n' : '') +
        (Array.isArray(s && s.items) ? s.items.join('\n') : '')).join('\n')
    : '';
  const text = [
    parsed.goal,
    parsed.overview,
    Array.isArray(parsed.priorities) ? parsed.priorities.join('\n') : '',
    stagesText,
    Array.isArray(parsed.plan) ? parsed.plan.join('\n') : '',
    Array.isArray(parsed.risks) ? parsed.risks.join('\n') : '',
    Array.isArray(parsed.tips) ? parsed.tips.join('\n') : ''
  ].filter(Boolean).join('\n').slice(0, 3500);
  if (!text) return null;
  try {
    if (cloud.openapi && cloud.openapi.security &&
        typeof cloud.openapi.security.msgSecCheck === 'function') {
      await cloud.openapi.security.msgSecCheck({ content: text, version: 2, scene: 1, openid });
      return null;
    }
    if (process.env.STRICT_SEC === '1') {
      await refundReviewQuota(openid);
      return { ok: false, code: 'content_blocked', msg: 'content_blocked', reason: 'sec_not_enabled' };
    }
    return null;
  } catch (secErr) {
    const errStr = JSON.stringify(secErr) + String(secErr && secErr.message || '');
    if (/87014|risky|content/i.test(errStr)) {
      await refundReviewQuota(openid);
      return { ok: false, code: 'content_blocked', msg: 'content_blocked', reason: 'ai_output_risky' };
    }
    return null; // SDK 异常 fail-open（教育类无 UGC）
  }
}

// 付费闸门：AI 定制复习方案为 VIP 专属。云端权威校验，防前端绕过直接调函数。
// 与 consent 的 fail-open 不同，付费功能 fail-closed：读不到 VIP 状态宁可拒。
async function verifyReviewVip(openid) {
  // 全免费阶段：默认放行（真支付未上线，VIP 拿不到 → 否则功能死路）。
  // 接入真支付后，在云函数环境变量设 REVIEW_PLAN_REQUIRE_VIP=1 即恢复 VIP 专属闸门。
  if (process.env.REVIEW_PLAN_REQUIRE_VIP !== '1') return null;
  try {
    const u = await db.collection('users').where({ _openid: openid })
      .field({ vip: true, vipExpireAt: true }).limit(1).get();
    const ud = (u.data && u.data[0]) || {};
    // 必须同时满足 vip=true 且 vipExpireAt 在未来。
    // 旧实现 `!ud.vipExpireAt || ... > now` 让 vipExpireAt=null 的"永久 VIP"漏洞数据通过；
    // 任何人只要把 vip 字段改 true（或被错误初始化为 true 且未设 expireAt）就能白嫖。
    const expMs = ud.vipExpireAt ? Number(new Date(ud.vipExpireAt)) : 0;
    const vipOk = !!ud.vip && expMs > Date.now();
    if (!vipOk) return { ok: false, code: 'vip_required', msg: 'AI 定制复习方案为 VIP 专属功能' };
  } catch (_) {
    return { ok: false, code: 'vip_required', msg: 'AI 定制复习方案为 VIP 专属功能' };
  }
  return null;
}

async function handleReviewPlan(event, openid) {
  if (!openid) return { ok: false, code: 'unauthenticated', msg: '未登录' };
  if (PROVIDER !== 'cloudbase-ai' && !API_KEY) {
    return { ok: false, code: 'ai_not_configured', configured: false, msg: 'AI 未配置，请先配置 DEEPSEEK_API_KEY（或 OPENAI_API_KEY / XIAOMI_MIMO_API_KEY）' };
  }
  if (!isAllowedBaseUrl(BASE_URL)) {
    return { ok: false, code: 'ai_domain_blocked', msg: 'AI 服务域名未授权，请联系管理员' };
  }

  try { await assertNotDeleting(db, openid); }
  catch (e) { return { ok: false, code: e.code || 'account_deleting', msg: '账号正在注销中，请稍后重试' }; }

  // AI 调用贵且慢，限频 3s/1 次
  if (!await RL.allow(db, 'aiReviewPlan:' + openid, 3000, 1)) {
    return { ok: false, code: 'rate_limited', msg: '操作过于频繁，请稍后再试' };
  }

  // 儿童 + 未勾选第三方 AI 同意：云端二次闸门（复用单题逻辑）
  const consentErr = await verifyConsent(openid);
  if (consentErr) return consentErr;

  // 付费闸门：VIP 专属（云端权威，防前端绕过）
  const vipErr = await verifyReviewVip(openid);
  if (vipErr) return vipErr;

  // 先聚合摘要；没有错题则不扣配额直接返回
  const digest = await buildReviewDigest(openid);
  if (!digest.total) return { ok: false, code: 'no_wrongs', msg: '还没有错题，先去收集几道再来生成方案' };

  // 扣配额（独立 review 桶，不占用单题讲题额度）
  const quota = await chargeDailyQuota(db, { openid, key: 'review', limit: REVIEW_DAILY_LIMIT });
  if (!quota || !quota.ok) {
    return quota || { ok: false, code: 'quota_exhausted', msg: '今日复习方案额度已用完' };
  }

  const userGrade = sanitizeHint(event && event.userGrade).slice(0, 20);
  const payload = {
    model: MODEL,
    messages: [
      { role: 'system', content: buildReviewSystemPrompt(userGrade) },
      { role: 'user', content: '【学生错题统计摘要】\n' + digest.text + '\n\n请据此输出 JSON 复习方案。' }
    ],
    response_format: { type: 'json_object' },
    temperature: 0.4,
    max_tokens: 3600   // 上调：扩 goal/stages/risks 后单次产出更长
  };

  let resp;
  try {
    resp = await callChatCompletions(payload);
    if (resp.status === 400 || resp.status === 422) {
      const txt = await resp.text();
      if (/response_format|json_object|unsupported|不支持/i.test(txt)) {
        const retry = { ...payload };
        delete retry.response_format;
        resp = await callChatCompletions(retry);
      } else {
        await refundReviewQuota(openid);
        return { ok: false, code: 'ai_bad_response', msg: `${PROVIDER} ${resp.status}: ${txt.slice(0, 200)}` };
      }
    }
  } catch (e) {
    await refundReviewQuota(openid);
    return { ok: false, code: 'ai_network', msg: `${PROVIDER} 网络失败: ` + e.message };
  }

  if (!resp.ok) {
    const t = await resp.text();
    await refundReviewQuota(openid);
    return { ok: false, code: 'ai_bad_response', msg: `${PROVIDER} ${resp.status}: ${t.slice(0, 200)}` };
  }

  const j = await resp.json();
  const content = j.choices && j.choices[0] && j.choices[0].message && j.choices[0].message.content;
  if (!content) { await refundReviewQuota(openid); return { ok: false, code: 'ai_bad_response', msg: `${PROVIDER} 空响应` }; }

  let parsed;
  {
    const r = tryParseAIJson(content);
    if (!r.ok) {
      await refundReviewQuota(openid);
      return { ok: false, code: 'ai_bad_response', msg: 'JSON 解析失败', raw: r.raw.slice(0, 300) };
    }
    parsed = r.parsed;
  }

  const blocked = await reviewOutputSecCheck(openid, parsed);
  if (blocked) return blocked;

  // stages 是嵌套对象数组，单独清洗
  const stages = sanitizeStages(parsed.stages);

  return {
    ok: true,
    provider: PROVIDER,
    model: MODEL,
    goal: cleanString(parsed.goal, 80),
    overview: cleanString(parsed.overview, 240),
    priorities: cleanStringArray(parsed.priorities, 6, 240),
    stages,
    plan: cleanStringArray(parsed.plan, 10, 300),
    risks: cleanStringArray(parsed.risks, 5, 200),
    tips: cleanStringArray(parsed.tips, 8, 200),
    usage: j.usage
  };
}

// 清洗 stages 数组：每项 { label:string, items:string[] }，丢非法项
function sanitizeStages(raw) {
  if (!Array.isArray(raw)) return [];
  const out = [];
  for (const s of raw) {
    if (!s || typeof s !== 'object') continue;
    const label = cleanString(s.label, 60);
    const items = cleanStringArray(s.items, 6, 260);
    if (!label || !items.length) continue;
    out.push({ label, items });
    if (out.length >= 6) break;
  }
  return out;
}

// ===== AI 出同类型题 · 自测练习（op='practice'）=====
// 复用本文件的 callChatCompletions / verifyConsent / RL / sanitizeHint / 内容安全设施，
// 走纯文本：拿原错题的知识点+题型+学科+年级+题干摘要，让模型出 1 道难度相当的新题。
// 独立配额桶 key='practice'，免费每日 3 道，不占用单题讲题 / 复习方案额度。
const PRACTICE_DAILY_LIMIT = Number(process.env.AI_PRACTICE_DAILY_LIMIT) || 3;

function buildPracticeSystemPrompt(userGrade) {
  const gradeLine = userGrade
    ? `学生当前就读年级：${userGrade}。新题的难度、用词、情境都要贴合该年级，不要超纲或低龄化。`
    : '学生年级未知，请按知识点判断学段，难度尽量贴近原题。';
  return `你是中小学命题老师。下面给你一道学生错题的知识点、题型、学科和题干摘要，请据此出一道"同类型新题"用于学生自测。
${gradeLine}
硬性要求：
1. 同知识点、同题型、难度相当：换数字、换情境、换问法，必须是一道全新的题，绝不能照抄或仅微调原题题干。
2. 只出纯文字题，绝不出需要看图/图片/图形观察的题；选择题、填空题、解答题都用文字把条件描述清楚。
3. 选择题要在 question 里写全选项（如「A. … B. … C. … D. …」）；答案唯一且可明确判定。
4. answer 写标准答案（选择题写选项字母+内容）；explain 写清解题思路，让学生对完答案能看懂为什么。
5. 公式用手机可读纯文本(a/b、√(x)、a^2、Σ(k=0..N))，不要 LaTeX / Markdown 数学标记。
严格输出 JSON，不要 markdown 围栏，不要 JSON 以外的任何文字。
重要：字符串值内部如需引用某个词或专有名词，必须使用中文引号「」或『』，严禁使用英文双引号 " （会破坏 JSON 转义）。例如写「轴对称图形」而不是 "轴对称图形"。
JSON 结构:
{
  "question": "新题题干（含选项，如果是选择题）",
  "answer": "标准答案",
  "explain": "解题思路，2-4 句",
  "questionType": "题型(单选/多选/判断/填空/计算/应用/解答/阅读/作文/其他)"
}`;
}

// 退 practice 桶配额（chargeDailyQuota key='practice' → docId openid_practice_YYYY-MM-DD）
async function refundPracticeQuota(openid) {
  if (!openid) return;
  try {
    const today = new Date().toISOString().slice(0, 10);
    const _ = db.command;
    await db.collection('ai_quota').doc(`${openid}_practice_${today}`)
      .where({ count: _.gt(0) })
      .update({ data: { count: _.inc(-1), updatedAt: db.serverDate() } })
      .catch(() => {});
  } catch (_) { /* 退配额失败只忽略，不影响主链 */ }
}

async function practiceOutputSecCheck(openid, parsed) {
  const text = [parsed.question, parsed.answer, parsed.explain]
    .filter(Boolean).join('\n').slice(0, 2500);
  if (!text) return null;
  try {
    if (cloud.openapi && cloud.openapi.security &&
        typeof cloud.openapi.security.msgSecCheck === 'function') {
      await cloud.openapi.security.msgSecCheck({ content: text, version: 2, scene: 1, openid });
      return null;
    }
    if (process.env.STRICT_SEC === '1') {
      await refundPracticeQuota(openid);
      return { ok: false, code: 'content_blocked', msg: 'content_blocked', reason: 'sec_not_enabled' };
    }
    return null;
  } catch (secErr) {
    const errStr = JSON.stringify(secErr) + String(secErr && secErr.message || '');
    if (/87014|risky|content/i.test(errStr)) {
      await refundPracticeQuota(openid);
      return { ok: false, code: 'content_blocked', msg: 'content_blocked', reason: 'ai_output_risky' };
    }
    return null; // SDK 异常 fail-open（教育类无 UGC）
  }
}

async function handlePractice(event, openid) {
  if (!openid) return { ok: false, code: 'unauthenticated', msg: '未登录' };
  if (PROVIDER !== 'cloudbase-ai' && !API_KEY) {
    return { ok: false, code: 'ai_not_configured', configured: false, msg: 'AI 未配置，请先配置 DEEPSEEK_API_KEY（或 OPENAI_API_KEY / XIAOMI_MIMO_API_KEY）' };
  }
  if (!isAllowedBaseUrl(BASE_URL)) {
    return { ok: false, code: 'ai_domain_blocked', msg: 'AI 服务域名未授权，请联系管理员' };
  }

  try { await assertNotDeleting(db, openid); }
  catch (e) { return { ok: false, code: e.code || 'account_deleting', msg: '账号正在注销中，请稍后重试' }; }

  // AI 调用贵且慢，限频 3s/1 次
  if (!await RL.allow(db, 'aiPractice:' + openid, 3000, 1)) {
    return { ok: false, code: 'rate_limited', msg: '操作过于频繁，请稍后再试' };
  }

  // 儿童 + 未勾选第三方 AI 同意：云端二次闸门（复用单题逻辑）
  const consentErr = await verifyConsent(openid);
  if (consentErr) return consentErr;

  // 归属校验：practice 必须基于本人已存在的错题（与单题 AI 的 verifyOwnership 同口径）。
  // 防止有人直接调云函数、不拥有任何错题就白嫖出题额度。放在扣配额之前，故无需 refund。
  const wrongId = cleanString(event && event.wrongId, 64).trim();
  if (!wrongId) return { ok: false, code: 'missing_param', msg: '缺少题目来源' };
  const ownRes = await db.collection('wrongs')
    .where({ _openid: openid, _id: wrongId }).limit(1).get().catch(() => ({ data: [] }));
  if (!ownRes.data || !ownRes.data.length) return { ok: false, code: 'permission_denied', msg: '无权限' };

  // 入参净化：题干摘要等客户端文本绝不未净化拼进 prompt
  const knowledge = cleanStringArray(event && event.knowledge, 6, 60);
  const questionType = normalizeQuestionType(event && event.questionType);
  const subject = normalizeSubject(event && event.subject);
  const userGrade = sanitizeHint(event && event.userGrade).slice(0, 20);
  const stem = sanitizeHint(event && event.stem);

  // 扣配额（独立 practice 桶，不占用单题讲题 / 复习方案额度）
  const quota = await chargeDailyQuota(db, { openid, key: 'practice', limit: PRACTICE_DAILY_LIMIT });
  if (!quota || !quota.ok) {
    return quota || { ok: false, code: 'quota_exhausted', msg: '今日出题额度已用完' };
  }

  const digest = [
    subject ? `学科：${subject}` : '',
    questionType ? `题型：${questionType}` : '',
    knowledge.length ? `知识点：${knowledge.join('、')}` : '',
    stem ? `原题题干摘要（仅供参考，不要照抄）：<<<${stem}>>>` : ''
  ].filter(Boolean).join('\n');

  const payload = {
    model: MODEL,
    messages: [
      { role: 'system', content: buildPracticeSystemPrompt(userGrade) },
      { role: 'user', content: '【原错题信息】\n' + (digest || '（信息有限，请按常见题出一道适合该学段的同类基础题）') + '\n\n请据此出 1 道同类型新题，严格输出 JSON。' }
    ],
    response_format: { type: 'json_object' },
    temperature: 0.7,
    max_tokens: 1600
  };

  let resp;
  try {
    resp = await callChatCompletions(payload);
    if (resp.status === 400 || resp.status === 422) {
      const txt = await resp.text();
      if (/response_format|json_object|unsupported|不支持/i.test(txt)) {
        const retry = { ...payload };
        delete retry.response_format;
        resp = await callChatCompletions(retry);
      } else {
        await refundPracticeQuota(openid);
        return { ok: false, code: 'ai_bad_response', msg: `${PROVIDER} ${resp.status}: ${txt.slice(0, 200)}` };
      }
    }
  } catch (e) {
    await refundPracticeQuota(openid);
    if (e && (e.name === 'AbortError' || /aborted/i.test(e.message || ''))) {
      return { ok: false, code: 'ai_timeout', msg: 'AI 出题超时，已退回今天的额度' };
    }
    return { ok: false, code: 'ai_network', msg: `${PROVIDER} 网络失败: ` + e.message };
  }

  if (!resp.ok) {
    const t = await resp.text();
    await refundPracticeQuota(openid);
    return { ok: false, code: 'ai_bad_response', msg: `${PROVIDER} ${resp.status}: ${t.slice(0, 200)}` };
  }

  const j = await resp.json();
  const content = j.choices && j.choices[0] && j.choices[0].message && j.choices[0].message.content;
  if (!content) { await refundPracticeQuota(openid); return { ok: false, code: 'ai_bad_response', msg: `${PROVIDER} 空响应` }; }

  let parsed;
  {
    const r = tryParseAIJson(content);
    if (!r.ok) {
      await refundPracticeQuota(openid);
      return { ok: false, code: 'ai_bad_response', msg: 'JSON 解析失败', raw: r.raw.slice(0, 300) };
    }
    parsed = r.parsed;
  }

  const blocked = await practiceOutputSecCheck(openid, parsed);
  if (blocked) return blocked;

  const question = cleanString(parsed.question, 2000).trim();
  if (!question) {
    await refundPracticeQuota(openid);
    return { ok: false, code: 'ai_bad_response', msg: 'AI 没有出出题目，请重试' };
  }

  return {
    ok: true,
    provider: PROVIDER,
    model: MODEL,
    question,
    answer: cleanString(parsed.answer, 2000),
    explain: cleanString(parsed.explain, 3000),
    questionType: normalizeQuestionType(parsed.questionType || questionType),
    usage: j.usage
  };
}

// ===== 学情报告 · AI 版（op='learningReport'）=====
// VIP/试用专属（主入口 requireVipOrTrial 已统一拦）。云端聚合本人错题统计 → 家长向诊断 + 提分建议。
// 独立配额桶 key='report'，不占用讲题/复习/出题额度。
const REPORT_DAILY_LIMIT = Number(process.env.AI_REPORT_DAILY_LIMIT) || 3;
// 错因 id → 中文（与前端 utils/knowledge-data.js / 本文件 ERROR_TYPE_IDS 对齐）
const ERROR_TYPE_CN = { careless: '粗心', concept: '概念不清', method: '方法不当', read: '审题有误', forget: '知识遗忘', noid: '没思路' };

function buildReportSystemPrompt(userGrade) {
  const gradeLine = userGrade
    ? `孩子当前年级：${userGrade}。诊断与建议要贴合该年级，用家长能听懂、能上手的话。`
    : '孩子年级未知，请按错题内容判断学段，用家长能听懂的话。';
  return `你是一位贴心、专业的中小学学习诊断老师，正在给【家长】写一份孩子的学情报告。
${gradeLine}
要求：
1. 紧扣给到的数据（学科分布、薄弱知识点、错因构成、掌握度、复习坚持情况），点名到具体学科/知识点/错因，不要空话套话。
2. 站在"帮孩子进步、让家长放心"的角度：先讲清现状与根因（如「粗心占比偏高=习惯问题，可限时训练」「概念不清偏多=需回看课本例题」），再给可执行的下一步。
3. 语气温和、肯定为主，但要诚实指出问题；让家长读完知道"孩子卡在哪、为什么、接下来怎么帮"。
4. 公式用手机可读纯文本，不要 LaTeX。
严格输出 JSON，不要 markdown 围栏，不要 JSON 以外的任何文字。
重要：字符串值内部如需引用词语用中文引号「」，严禁英文双引号。
JSON 结构:
{
  "summary": "给家长的总体诊断，3-4 句：孩子整体情况 + 最该关注的 1-2 个点",
  "weakAreas": ["薄弱点：点名学科+知识点 + 一句为什么弱/怎么补", "..."],
  "whyWrong": "错因分析 2-3 句：主要错在哪类原因 + 各自意味着什么 + 对应改善方向",
  "nextSteps": ["可执行的下一步：做什么、做多少、怎么做（家长可监督）", "..."],
  "encouragement": "给孩子/家长的一句鼓励，真诚不浮夸"
}`;
}

// 云端聚合本人错题学情摘要（口径可信、防前端篡改）
async function buildReportDigest(openid) {
  const r = await db.collection('wrongs')
    .where({ _openid: openid })
    .field({ subject: true, practiced: true, lastCorrect: true, nextReviewAt: true, mastery: true, errorType: true, knowledge: true, knowledgePoints: true })
    .orderBy('createdAt', 'desc')
    .limit(500)
    .get()
    .catch(() => ({ data: [] }));
  const list = r.data || [];
  const total = list.length;
  if (!total) return { total: 0, text: '' };

  const now = Date.now();
  const bySub = {};
  list.forEach(w => { const s = w.subject || '其他'; bySub[s] = (bySub[s] || 0) + 1; });
  const subLine = Object.entries(bySub).sort((a, b) => b[1] - a[1]).map(([s, c]) => `${s} ${c} 道`).join('、');

  let mastered = 0, weak = 0, never = 0, overdue = 0;
  list.forEach(w => {
    const p = w.practiced || 0;
    if (p === 0) never++;
    if (p >= 5 || (p >= 1 && w.lastCorrect === true && (w.mastery || 0) >= 80)) mastered++;
    if (p <= 1 || (p >= 2 && w.lastCorrect === false)) weak++;
    if (w.nextReviewAt && new Date(w.nextReviewAt).getTime() < now) overdue++;
  });

  const errCnt = {};
  list.forEach(w => { if (w.errorType && ERROR_TYPE_CN[w.errorType]) errCnt[w.errorType] = (errCnt[w.errorType] || 0) + 1; });
  const errLine = Object.entries(errCnt).sort((a, b) => b[1] - a[1])
    .map(([k, c]) => `${ERROR_TYPE_CN[k]} ${c} 道`).join('、') || '（错因多数未标注）';

  const kw = {};
  list.forEach(w => {
    const ks = (Array.isArray(w.knowledgePoints) && w.knowledgePoints.length) ? w.knowledgePoints : (Array.isArray(w.knowledge) ? w.knowledge : []);
    ks.forEach(k => { const kk = cleanString(k, 30).trim(); if (kk) kw[kk] = (kw[kk] || 0) + 1; });
  });
  const topKw = Object.entries(kw).sort((a, b) => b[1] - a[1]).slice(0, 10).map(([k, c]) => `${k}(${c})`).join('、');

  const text = [
    `错题总数：${total} 道`,
    `学科分布：${subLine}`,
    `掌握情况：较好掌握约 ${mastered} 道；薄弱（练习≤1 次或最近仍做错）${weak} 道；从未复习 ${never} 道`,
    `复习坚持：逾期未复习 ${overdue} 道`,
    `错因构成：${errLine}`,
    topKw ? `高频/薄弱知识点：${topKw}` : ''
  ].filter(Boolean).join('\n');

  return { total, text };
}

async function refundReportQuota(openid) {
  if (!openid) return;
  try {
    const today = new Date().toISOString().slice(0, 10);
    const _ = db.command;
    await db.collection('ai_quota').doc(`${openid}_report_${today}`)
      .where({ count: _.gt(0) })
      .update({ data: { count: _.inc(-1), updatedAt: db.serverDate() } })
      .catch(() => {});
  } catch (_) { /* 退配额失败忽略 */ }
}

async function reportOutputSecCheck(openid, parsed) {
  const text = [
    parsed.summary,
    Array.isArray(parsed.weakAreas) ? parsed.weakAreas.join('\n') : '',
    parsed.whyWrong,
    Array.isArray(parsed.nextSteps) ? parsed.nextSteps.join('\n') : '',
    parsed.encouragement
  ].filter(Boolean).join('\n').slice(0, 3000);
  if (!text) return null;
  try {
    if (cloud.openapi && cloud.openapi.security && typeof cloud.openapi.security.msgSecCheck === 'function') {
      await cloud.openapi.security.msgSecCheck({ content: text, version: 2, scene: 1, openid });
      return null;
    }
    if (process.env.STRICT_SEC === '1') { await refundReportQuota(openid); return { ok: false, code: 'content_blocked', msg: 'content_blocked' }; }
    return null;
  } catch (secErr) {
    const errStr = JSON.stringify(secErr) + String(secErr && secErr.message || '');
    if (/87014|risky|content/i.test(errStr)) { await refundReportQuota(openid); return { ok: false, code: 'content_blocked', msg: 'content_blocked' }; }
    return null; // SDK 异常 fail-open（教育类无 UGC）
  }
}

async function handleLearningReport(event, openid) {
  if (!openid) return { ok: false, code: 'unauthenticated', msg: '未登录' };
  if (PROVIDER !== 'cloudbase-ai' && !API_KEY) return { ok: false, code: 'ai_not_configured', configured: false, msg: 'AI 未配置，请先配置 DEEPSEEK_API_KEY' };
  if (!isAllowedBaseUrl(BASE_URL)) return { ok: false, code: 'ai_domain_blocked', msg: 'AI 服务域名未授权，请联系管理员' };

  try { await assertNotDeleting(db, openid); }
  catch (e) { return { ok: false, code: e.code || 'account_deleting', msg: '账号正在注销中，请稍后重试' }; }

  if (!await RL.allow(db, 'aiLearningReport:' + openid, 3000, 1)) {
    return { ok: false, code: 'rate_limited', msg: '操作过于频繁，请稍后再试' };
  }

  const digest = await buildReportDigest(openid);
  if (!digest.total) return { ok: false, code: 'no_wrongs', msg: '还没有错题，先收集几道再来看学情报告' };

  const quota = await chargeDailyQuota(db, { openid, key: 'report', limit: REPORT_DAILY_LIMIT });
  if (!quota || !quota.ok) return quota || { ok: false, code: 'quota_exhausted', msg: '今日学情报告额度已用完' };

  const userGrade = sanitizeHint(event && event.userGrade).slice(0, 20);
  const payload = {
    model: MODEL,
    messages: [
      { role: 'system', content: buildReportSystemPrompt(userGrade) },
      { role: 'user', content: '【孩子错题统计摘要】\n' + digest.text + '\n\n请据此输出 JSON 学情报告。' }
    ],
    response_format: { type: 'json_object' },
    temperature: 0.5,
    max_tokens: 2400
  };

  let resp;
  try {
    resp = await callChatCompletions(payload);
    if (resp.status === 400 || resp.status === 422) {
      const txt = await resp.text();
      if (/response_format|json_object|unsupported|不支持/i.test(txt)) {
        const retry = { ...payload };
        delete retry.response_format;
        resp = await callChatCompletions(retry);
      } else {
        await refundReportQuota(openid);
        return { ok: false, code: 'ai_bad_response', msg: `${PROVIDER} ${resp.status}: ${txt.slice(0, 200)}` };
      }
    }
  } catch (e) {
    await refundReportQuota(openid);
    if (e && (e.name === 'AbortError' || /aborted/i.test(e.message || ''))) {
      return { ok: false, code: 'ai_timeout', msg: 'AI 生成超时，已退回今天的额度' };
    }
    return { ok: false, code: 'ai_network', msg: `${PROVIDER} 网络失败: ` + e.message };
  }

  if (!resp.ok) {
    const t = await resp.text();
    await refundReportQuota(openid);
    return { ok: false, code: 'ai_bad_response', msg: `${PROVIDER} ${resp.status}: ${t.slice(0, 200)}` };
  }

  const j = await resp.json();
  const content = j.choices && j.choices[0] && j.choices[0].message && j.choices[0].message.content;
  if (!content) { await refundReportQuota(openid); return { ok: false, code: 'ai_bad_response', msg: `${PROVIDER} 空响应` }; }

  let parsed;
  {
    const pr = tryParseAIJson(content);
    if (!pr.ok) { await refundReportQuota(openid); return { ok: false, code: 'ai_bad_response', msg: 'JSON 解析失败', raw: pr.raw.slice(0, 300) }; }
    parsed = pr.parsed;
  }

  const blocked = await reportOutputSecCheck(openid, parsed);
  if (blocked) return blocked;

  return {
    ok: true,
    provider: PROVIDER,
    model: MODEL,
    summary: cleanString(parsed.summary, 400),
    weakAreas: cleanStringArray(parsed.weakAreas, 8, 200),
    whyWrong: cleanString(parsed.whyWrong, 400),
    nextSteps: cleanStringArray(parsed.nextSteps, 8, 240),
    encouragement: cleanString(parsed.encouragement, 200),
    usage: j.usage
  };
}

  return {
    handleReviewPlan, handlePractice, handleLearningReport,
    _buildReportDigest: buildReportDigest,
    _buildReportSystemPrompt: buildReportSystemPrompt
  };
};
