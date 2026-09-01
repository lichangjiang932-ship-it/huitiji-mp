// tests/practice-question.test.js
// 锁定「AI 出同类型题」自测练习：
//   后端 op:'practice' → handlePractice 走独立 practice 配额桶 / consent 闸门 /
//   域名守卫 / 输出清洗 / 入参净化；前端 detail 自评 patch 正确（我会了 inc practiced，
//   还不会 不加 practiced）。
// 本测试聚焦其他行为，关掉全功能 VIP 门禁（vip-gate 急停开关），fake db 无 users 档案
process.env.VIP_GATE_DISABLED = '1';
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const Module = require('module');

function read(p) { return fs.readFileSync(path.join(__dirname, '..', p), 'utf8'); }

// ============ 一、后端源码静态守卫 ============
// handle* 文本 op 已拆到 text-ops.js（同目录，依赖注入）；静态守卫读两份源码拼接。
const cloud = read('cloudfunctions/aiAnalyzeWrong/index.js') + '\n' + read('cloudfunctions/aiAnalyzeWrong/text-ops.js');

// dispatch：op:'practice' 分流到 handlePractice（拆分后经 textOps）
assert.ok(/event\.op === 'practice'\) return textOps\.handlePractice/.test(cloud),
  "main 应按 op:'practice' 分流到 textOps.handlePractice");

// 独立 practice 配额桶（key='practice'），不复用 ai / review 桶
assert.ok(/chargeDailyQuota\(db, \{ openid, key: 'practice', limit: PRACTICE_DAILY_LIMIT \}\)/.test(cloud),
  "handlePractice 应走独立 practice 配额桶 key='practice'");
assert.ok(/const PRACTICE_DAILY_LIMIT = Number\(process\.env\.AI_PRACTICE_DAILY_LIMIT\) \|\| 3/.test(cloud),
  'practice 免费每日 3 道');
// 退桶函数：docId 用 _practice_ 前缀，绝不退到单题 ai 桶或 review 桶
assert.ok(/refundPracticeQuota/.test(cloud) && /openid\}_practice_\$\{today/.test(cloud),
  'refundPracticeQuota 应退 practice 桶（_practice_ docId）');
// 失败路径必须 refund（2026-09 起带幂等 refundKey，经 quota_refunds 占位去重）
assert.ok((cloud.match(/await refundPracticeQuota\(openid, refundKey\)/g) || []).length >= 4,
  'handlePractice 各失败分支都应带 refundKey 退 practice 配额');

// consent 闸门复用（verifyConsent）
assert.ok(/handlePractice[\s\S]*?const consentErr = await verifyConsent\(openid\)/.test(cloud),
  'handlePractice 应复用 verifyConsent 儿童授权闸门');

// 归属校验：practice 必须校验 wrongId 属于本人（与单题 AI verifyOwnership 同口径，防直接调函数白嫖）
assert.ok(/where\(\{ _openid: openid, _id: wrongId \}\)/.test(cloud),
  'handlePractice 应校验 wrongId 归属本人');

// 域名守卫
assert.ok(/handlePractice[\s\S]*?isAllowedBaseUrl\(BASE_URL\)/.test(cloud),
  'handlePractice 应有 isAllowedBaseUrl 域名守卫');

// 入参净化：题干摘要走 sanitizeHint，绝不把未净化客户端文本拼进 prompt
assert.ok(/const stem = sanitizeHint\(event && event\.stem\)/.test(cloud),
  '原题题干摘要必须走 sanitizeHint 净化');
assert.ok(/原题题干摘要（仅供参考，不要照抄）：<<<\$\{stem\}>>>/.test(cloud),
  'prompt 里拼的是净化后的 stem');

// 输出走文本安全审查 + 字段长度清洗
assert.ok(/practiceOutputSecCheck/.test(cloud),
  'AI 出题输出应过 practiceOutputSecCheck');
assert.ok(/question: cleanString\(/.test(cloud) || /cleanString\(parsed\.question/.test(cloud),
  '输出字段应做长度清洗');

// 不出图片题：system prompt 明确禁图
assert.ok(/绝不出需要看图\/图片\/图形/.test(cloud),
  'practice system prompt 必须禁止出图片题');

// ============ 二、后端运行时：配额桶独立 + consent 闸门 ============
function patchRequire(stubMap) {
  const original = Module.prototype.require;
  Module.prototype.require = function (id) {
    if (Object.prototype.hasOwnProperty.call(stubMap, id)) return stubMap[id];
    return original.apply(this, arguments);
  };
  return () => { Module.prototype.require = original; };
}

// 记录所有被扣配额的 docId，验证用的是 practice 桶
const chargedKeys = [];
const state = { users: {}, wrongs: {} };

function makeDb() {
  const _cmd = { inc: (n) => ({ __op: 'inc', n }), gt: (v) => ({ __op: 'gt', v }), lt: (v) => ({ __op: 'lt', v }), eq: (v) => ({ __op: 'eq', v }) };
  function whereChain(name, q) {
    const all = Object.values(state[name] || {});
    const filtered = q ? all.filter(it => {
      for (const k in q) {
        const v = q[k];
        if (v && v.__op === 'eq') { if (it[k] !== v.v) return false; }
        else if (v && v.__op) { continue; } // inc/gt/lt 不参与过滤
        else if (it[k] !== v) return false;
      }
      return true;
    }) : all;
    const c = {
      field: () => c, orderBy: () => c,
      limit: () => ({ get: () => Promise.resolve({ data: filtered }) }),
      get: () => Promise.resolve({ data: filtered }),
      update: () => Promise.resolve({ stats: { updated: 0 } }),
    };
    return c;
  }
  return {
    command: _cmd,
    serverDate() { return '2026-06-02T00:00:00Z'; },
    collection(name) {
      return {
        doc(_id) {
          return {
            get: () => Promise.resolve({ data: null }),
            update: () => Promise.resolve({ stats: { updated: 0 } }),
            set: () => Promise.resolve({}),
            where: () => ({ update: () => Promise.resolve({ stats: { updated: 0 } }) }),
          };
        },
        where(q) { return whereChain(name, q); },
        add: () => Promise.resolve({ _id: 'x' }),
      };
    },
    runTransaction(fn) {
      return Promise.resolve(fn({
        collection: (cname) => ({
          doc: (id) => ({
            get: () => Promise.resolve({ data: null }),
            update: () => Promise.resolve({}),
            set: () => { if (cname === 'ai_quota') chargedKeys.push(id); return Promise.resolve({}); },
          }),
        }),
      }));
    },
  };
}

const cloudStub = {
  DYNAMIC_CURRENT_ENV: 'test',
  init() {},
  getWXContext() { return { OPENID: 'oPRACTICE1' }; },
  database() { return makeDb(); },
  openapi: { security: {} }, // 无 msgSecCheck → fail-open（非 STRICT）
};

const restore = patchRequire({
  'wx-server-sdk': cloudStub,
  'node-fetch': () => Promise.reject(new Error('practice test should not hit real network')),
});

// 配好 API_KEY + 合法域名，让前置校验过，跑到配额/consent 节点
process.env.DEEPSEEK_API_KEY = 'test-key';
process.env.DEEPSEEK_BASE_URL = 'https://api.deepseek.com/v1';
delete process.env.STRICT_SEC;
delete process.env.NODE_ENV;

delete require.cache[require.resolve('../cloudfunctions/aiAnalyzeWrong/index.js')];
const ai = require('../cloudfunctions/aiAnalyzeWrong/index.js');

(async () => {
  try {
    // (a) 普通用户：扣配额走 practice 桶（docId 含 _practice_）。
    //     network reject → AI 调用失败，但配额已扣证明分桶正确，且会 refund。
    state.wrongs.wP1 = { _openid: 'oPRACTICE1', _id: 'wP1' };
    chargedKeys.length = 0;
    const r1 = await ai.main({ op: 'practice', wrongId: 'wP1', knowledge: ['一元一次方程'], questionType: '计算', subject: '数学' });
    assert.strictEqual(r1.ok, false, 'network reject 时 practice 应失败（已扣额已退额）');
    assert.ok(r1.code === 'ai_network' || r1.code === 'ai_timeout', 'practice 失败应是网络/超时类: ' + r1.code);
    assert.ok(chargedKeys.some(k => /_practice_/.test(k)), 'practice 必须扣 practice 桶（docId 含 _practice_），实际: ' + JSON.stringify(chargedKeys));
    assert.ok(!chargedKeys.some(k => /_review_/.test(k)), 'practice 不得扣 review 桶');

    // (a2) 归属校验：传不属于自己的 wrongId → permission_denied，且不扣配额（校验在扣额前）。
    chargedKeys.length = 0;
    const rOwn = await ai.main({ op: 'practice', wrongId: 'not-mine', knowledge: ['x'], questionType: '计算', subject: '数学' });
    assert.strictEqual(rOwn.ok, false);
    assert.strictEqual(rOwn.code, 'permission_denied', '不属于本人的 wrongId 应被拒');
    assert.ok(!chargedKeys.length, '归属校验失败不应扣配额');

    // (b) 零打扰：成年默认放行；历史 minor 标记不再被 consent 闸门拦（产品决策变更）。
    //     verifyConsent 恒返回 null，走到配额/网络节点（network reject → 失败但已扣已退）。
    state.users.u_minor = { _openid: 'oMINOR', ageGroup: 'minor', aiConsent: false };
    state.wrongs.wM1 = { _openid: 'oMINOR', _id: 'wM1' };
    cloudStub.getWXContext = () => ({ OPENID: 'oMINOR' });
    chargedKeys.length = 0;
    const r2 = await ai.main({ op: 'practice', wrongId: 'wM1', knowledge: ['分数'], questionType: '填空', subject: '数学' });
    assert.strictEqual(r2.ok, false);
    assert.notStrictEqual(r2.code, 'ai_consent_required', 'minor 不再被 consent 闸门拦');
    assert.ok(r2.code === 'ai_network' || r2.code === 'ai_timeout', 'minor 放行后走网络失败: ' + r2.code);
    cloudStub.getWXContext = () => ({ OPENID: 'oPRACTICE1' });

    // (c) 域名守卫：BASE_URL 不在白名单 → ai_domain_blocked（需重载模块让 BASE_URL 重算）
    delete require.cache[require.resolve('../cloudfunctions/aiAnalyzeWrong/index.js')];
    process.env.DEEPSEEK_BASE_URL = 'https://evil.example.com/v1';
    const ai2 = require('../cloudfunctions/aiAnalyzeWrong/index.js');
    const r3 = await ai2.main({ op: 'practice', knowledge: ['x'], questionType: '计算', subject: '数学' });
    assert.strictEqual(r3.ok, false);
    assert.strictEqual(r3.code, 'ai_domain_blocked', '越权域名应被守卫拦');

    restore();
  } catch (e) {
    restore();
    throw e;
  }

  // ============ 三、前端 detail：自评 patch 正确 ============
  const js = read('miniprogram/pages/detail/detail.js');
  // 入口 + 状态机
  assert.ok(/genPractice/.test(js), 'detail 应有 genPractice 出题');
  assert.ok(/practiceState/.test(js) && /'showing-question'/.test(js) && /'showing-answer'/.test(js),
    'detail 应有 idle/loading/showing-question/showing-answer 状态机');
  assert.ok(/op: 'practice'/.test(js), 'genPractice 应调 op:practice');
  assert.ok(/wrongId: item\._id/.test(js), 'genPractice 应传 wrongId 供后端归属校验');
  // 2026-06-11 H2: 自评统一走 refreshReviewPlan(item, correct)——
  // 「会了」practiced+1 并推进艾宾浩斯间隔；「还不会」不加 practiced、排近期重试。
  // （correct=false 不推进的语义由 review-still-practicing.test 锁 refreshReviewPlan 本体）
  assert.ok(/const review = refreshReviewPlan\(item, correct\)/.test(js),
    '自评应走 refreshReviewPlan 统一排期');
  assert.ok(/practiced: review\.practiced/.test(js) && /lastCorrect: !!correct/.test(js),
    'patch 应取 review.practiced + lastCorrect');
  assert.ok(/nextReviewAt: review\.nextReviewAt/.test(js) && /reviewIntervalIndex: review\.reviewIntervalIndex/.test(js),
    'patch 应同步 nextReviewAt/reviewIntervalIndex（自评也要更新复习时间表）');
  // mastery 不手动赋值数值，走 Mastery.tierOf（喂 review 后状态）
  assert.ok(/Mastery\.tierOf\(\{[\s\S]{0,120}practiced: review\.practiced/.test(js),
    'mastery 档位应由 Mastery.tierOf 按 review 后状态重算');
  // 走现有 updateWrong
  assert.ok(/C\.call\('updateWrong', \{ id: this\.data\.id, patch \}\)/.test(js),
    '自评落库走现有 updateWrong');

  // 前端不引入 emoji（detail 自测相关新增块）—— 简单扫非 ASCII emoji 区间
  const wxml = read('miniprogram/pages/detail/detail.wxml');
  const emojiRe = /[\u{1F000}-\u{1FAFF}\u{2600}-\u{27BF}]/u;
  assert.ok(!emojiRe.test(wxml.match(/同类题自测[\s\S]*?<\/view>\s*<\/view>/) ? RegExp.lastMatch : ''),
    'detail.wxml 自测块不应含 emoji');

  // updateWrong 允许 practiced/lastCorrect/lastPracticeAt（自评字段在白名单内）
  const uw = read('cloudfunctions/updateWrong/index.js');
  ['practiced', 'lastCorrect', 'lastPracticeAt'].forEach(f => {
    assert.ok(new RegExp(`'${f}'`).test(uw), `updateWrong ALLOWED 应含 ${f}`);
  });

  console.log('practice-question ok');
})().catch((e) => { console.error(e); process.exit(1); });
