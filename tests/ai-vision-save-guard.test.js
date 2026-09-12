// ai-vision-save-guard.test.js · -502001 题面保存失败防护
// 覆盖三件事：
//   ① vision 落库大小必须按 utf8 字节算（中文 3 字节/字符，按字符估是 -502001 根因）
//   ② 超预算 vision 渐进截断后必须回到预算内，小 vision 原样透传
//   ③ sanitizeForDB 清理 undefined/NaN/Infinity/函数等 TCB 不支持的类型
//   ④ 截断必须发生在签名之前（源码顺序校验：signedJob 使用 visionForSave）

const assert = require('assert');
const fs = require('fs');
const path = require('path');
const Module = require('module');

function patchRequire(stubMap) {
  const original = Module.prototype.require;
  Module.prototype.require = function (id) {
    if (Object.prototype.hasOwnProperty.call(stubMap, id)) return stubMap[id];
    return original.apply(this, arguments);
  };
  return () => { Module.prototype.require = original; };
}

const restoreRequire = patchRequire({
  'wx-server-sdk': {
    DYNAMIC_CURRENT_ENV: 'test',
    init() {},
    getWXContext() { return { OPENID: 'oTEST' }; },
    database() {
      return {
        command: {},
        serverDate() { return new Date(); },
        collection() { return {}; }
      };
    }
  }
});

const AI = require('../cloudfunctions/aiAnalyzeWrong/index.js');
restoreRequire();

// ① 中文字节测量：300000 个汉字 = 900000 utf8 字节，而字符数只有 300001
{
  const cn = { t: '中'.repeat(300000) };
  const bytes = AI._jsonByteLen(cn);
  assert.strictEqual(bytes, 900008, `utf8 字节数应为 900008，实际 ${bytes}`);
  assert.notStrictEqual(bytes, JSON.stringify(cn).length, '不能退回按字符串长度估算');
}

// ② 超预算截断：12 道大题 + 长 steps 必须被压回预算内
{
  const big = {
    problemText: 'x'.repeat(100),
    questions: Array.from({ length: 12 }, () => ({
      stem: '题'.repeat(12000),
      options: ['A'.repeat(4000), 'B'.repeat(4000)],
      givens: 'g'.repeat(8000),
      asks: ['q'.repeat(2000)],
      diagramFacts: ['d'.repeat(2000)],
      uncertain: []
    })),
    visionSteps: Array.from({ length: 30 }, () => 's'.repeat(3000)),
    visionExplain: 'e'.repeat(10000),
    visionAnswer: 'a'.repeat(3000),
    ocrText: 'o'.repeat(20000),
    referenceAnswer: 'r'.repeat(10000),
    title: 't', questionCount: 12
  };
  const before = AI._jsonByteLen(big);
  assert.ok(before > AI._VISION_SAVE_MAX_BYTES, `测试数据应超预算，实际 ${before}`);
  const r = AI._truncateVisionForSave(big);
  assert.strictEqual(r.truncated, true, '超预算必须标记 truncated');
  const after = AI._jsonByteLen(r.vision);
  assert.ok(after > 0 && after <= AI._VISION_SAVE_MAX_BYTES,
    `截断后必须在预算内，实际 ${after} > ${AI._VISION_SAVE_MAX_BYTES}`);
  assert.ok(r.vision.questions.length <= 5, `截断后题数应 ≤5，实际 ${r.vision.questions.length}`);
}

// ②a 预算必须是「云函数请求体 100KB 文本上限」之下的保守值。
// 历史 bug：这里曾是 512KB（按文档体积上限估），实测持续 -502001 DATABASE_REQUEST_FAILED。
// 依据 CloudBase 官方错误码 EXCEED_MAX_PAYLOAD_SIZE：文本类型请求体 100KB。
{
  assert.ok(AI._VISION_SAVE_MAX_BYTES <= 96 * 1024,
    `vision 落库预算必须 ≤96KB（云函数文本请求体上限 100KB），实际 ${AI._VISION_SAVE_MAX_BYTES}`);
  assert.ok(AI._VISION_SAVE_MAX_BYTES >= 32 * 1024,
    '预算也不能小到装不下正常题面');
  assert.ok(AI._RESULT_SAVE_MAX_BYTES <= 96 * 1024,
    `解题结果落库预算必须 ≤96KB，实际 ${AI._RESULT_SAVE_MAX_BYTES}`);
}

// ②b 小 vision 原样透传（同一引用，不复制不丢字段）
{
  const small = { problemText: '1+1=?', questions: [{ stem: '1+1=?' }], title: 't' };
  const r = AI._truncateVisionForSave(small);
  assert.strictEqual(r.truncated, false);
  assert.strictEqual(r.vision, small, '未超预算应原样返回同一对象');
}

// ②c 极端大输入也必须收敛到预算内（不抛错）——含「题面本身就是几十 KB」这档，
// 此时各档的固定字段上限都不够，必须靠最后的按字节硬砍。
{
  const huge = {
    problemText: 'p'.repeat(3 * 1024 * 1024),
    questions: [{ stem: 'q'.repeat(1024 * 1024) }],
    visionSteps: ['s'.repeat(1024 * 1024)],
    visionExplain: 'e'.repeat(1024 * 1024)
  };
  const r = AI._truncateVisionForSave(huge);
  assert.ok(AI._jsonByteLen(r.vision) <= AI._VISION_SAVE_MAX_BYTES,
    `极端输入也必须收敛到预算内，实际 ${AI._jsonByteLen(r.vision)}`);
  assert.ok(r.vision.problemText.length > 0, '硬砍后仍要保留一段题面给解题模型');
}

// ②d 解题结果落库预算：answer/explain/steps/plan 全填满中文时必须被压回预算内，
// 且 answer 作为用户最需要的内容要尽量保留。
{
  const bigResult = AI._sanitizeForDB({
    answer: '答'.repeat(6000),
    explain: '解'.repeat(8000),
    steps: Array.from({ length: 20 }, () => '步'.repeat(600)),
    plan: Array.from({ length: 8 }, () => '复'.repeat(300)),
    ocrText: '题'.repeat(6000),
    comparisonNote: 'n'.repeat(500)
  });
  const before = AI._jsonByteLen(bigResult);
  assert.ok(before > AI._RESULT_SAVE_MAX_BYTES, `测试数据应超预算，实际 ${before}`);
  const r = AI._truncateResultForSave(bigResult);
  assert.strictEqual(r.truncated, true);
  const after = AI._jsonByteLen(r.result);
  assert.ok(after <= AI._RESULT_SAVE_MAX_BYTES,
    `结果截断后必须在预算内，实际 ${after} > ${AI._RESULT_SAVE_MAX_BYTES}`);
  assert.ok(r.result.answer && r.result.answer.length > 0, 'answer 必须保留');
}

// ③ sanitizeForDB：undefined 删除、NaN/Infinity→null、函数删除、Error→message
{
  const dirty = { a: undefined, b: NaN, c: Infinity, d: () => {}, e: new Error('x'), f: { g: undefined, h: 1 } };
  const clean = AI._sanitizeForDB(dirty);
  const out = JSON.parse(JSON.stringify(clean));
  assert.strictEqual(out.a, null, 'undefined 值应转为 null（TCB 不支持 undefined）');
  assert.strictEqual(out.b, null, 'NaN 应转 null');
  assert.strictEqual(out.c, null, 'Infinity 应转 null');
  assert.ok(!('d' in out), '函数字段应被删除');
  assert.strictEqual(out.e, 'x', 'Error 应转 message');
  assert.strictEqual(out.f.g, null, '嵌套 undefined 应转 null');
  assert.strictEqual(out.f.h, 1);
}

// ④ 源码顺序：签名(signedJob)里的 vision 必须来自截断后的 visionForSave，
// 否则落库数据与签名不一致 → solveExtracted 的 aiJobSignatureValid 必挂（ai_job_invalid）。
{
  const src = fs.readFileSync(
    path.join(__dirname, '..', 'cloudfunctions', 'aiAnalyzeWrong', 'index.js'), 'utf8'
  );
  const signedJobIdx = src.indexOf('const signedJob = {');
  const truncateIdx = src.indexOf('truncateVisionForSave(safeVision)');
  assert.ok(signedJobIdx > 0 && truncateIdx > 0, '截断与签名代码必须存在');
  assert.ok(truncateIdx < signedJobIdx, 'truncateVisionForSave 必须先于 signedJob 签名');
  const signedJobBlock = src.slice(signedJobIdx, signedJobIdx + 500);
  assert.ok(/vision: visionForSave/.test(signedJobBlock), 'signedJob 必须使用截断后的 visionForSave');
}

// ⑤ 占位 job 的 vision 必须是**空对象**而不是 null。
//
// 2026-09 生产事故（真实错误原文）：
//   -502001 multiple write errors: [{Cannot create field 'errorType' in element {vision: null}}]
// 起因：createEarlyVisionJob 建占位 job 时写 `vision: null`，随后 _callVisionAndSave 要把
// 整个 vision 对象（含 title/errorType/subject 等子字段）写进去 → MongoDB 不允许往值为
// null 的字段里创建子字段 → 每一次讲题都必然失败（与体积无关，实测 visionBytes 仅 1124B）。
{
  const raw = fs.readFileSync(
    path.join(__dirname, '..', 'cloudfunctions', 'aiAnalyzeWrong', 'index.js'), 'utf8'
  );
  // 先剥注释再断言：本次修复的说明注释里本身就会出现 `vision: null` 字面量，
  // 不剥的话断言会被自己的注释命中（踩过一次）。
  const codeOnly = raw.replace(/\/\/[^\n]*/g, '').replace(/\/\*[\s\S]*?\*\//g, '');
  const createIdx = codeOnly.indexOf('function createEarlyVisionJob(');
  const failIdx = codeOnly.indexOf('function failEarlyVisionJob(');
  assert.ok(createIdx > 0 && failIdx > createIdx, '两个函数必须存在且顺序正常');
  const createBlock = codeOnly.slice(createIdx, failIdx);
  assert.ok(!/vision:\s*null/.test(createBlock),
    'createEarlyVisionJob 不得写 `vision: null`（会导致 Cannot create field ... in element {vision: null}）');
  assert.ok(/vision:\s*\{\}/.test(createBlock),
    'createEarlyVisionJob 必须以空对象初始化 vision');
  assert.ok(!/vision:\s*null/.test(codeOnly),
    'aiAnalyzeWrong 全文件不得再出现 `vision: null`');
}

// ⑥ 签名自洽性：vision 从 null 换成 {} 后，新建 / vision_ready / 历史旧 job 三种形态
// 都必须能通过 aiJobSignatureValid（否则会从「保存失败」变成「ai_job_invalid」，
// 等于把一个 bug 换成另一个 bug）。
{
  process.env.DEEPSEEK_API_KEY = process.env.DEEPSEEK_API_KEY || 'test-secret-for-signature';
  const S = require(path.join(__dirname, '..', 'cloudfunctions', 'common', 'lib', 'ai-job-signature.js'));
  const KEY = process.env.DEEPSEEK_API_KEY;
  const roundTrip = (obj, status, quotaState) => {
    // valid() 会从**落库后的对象**重算签名，所以 status/quotaState 必须真的存在对象上，
    // 否则重算时读到 undefined → 必然失配（第一版测试就踩了这个坑）。
    obj.status = status;
    obj.quotaState = quotaState;
    obj.signature = S.sign(obj, status, quotaState, null, '', '', KEY);
    const readBack = JSON.parse(JSON.stringify(obj));
    readBack._id = 'J1';
    if (readBack.expiresAt) readBack.expiresAt = new Date(readBack.expiresAt);
    return S.valid(readBack, KEY);
  };
  const base = {
    _openid: 'oTEST', wrongId: 'w1', userGrade: '高一', hasReference: false,
    quotaDate: '2026-09-12', expiresAt: new Date(Date.now() + 1800000)
  };
  // ① 新建占位 job（vision: {}）
  assert.strictEqual(roundTrip({ ...base, vision: {} }, 'vision_running', 'charged'), true,
    'vision:{} 的新建 job 签名必须自洽');
  // ② vision_ready（带真实题面与 errorType 子字段）
  const ready = {
    ...base,
    vision: {
      title: 't', subject: '数学', errorType: 'concept', problemText: '1+1=?',
      questions: [{ no: 1, stem: '1+1=?', options: [], givens: [], asks: [], diagramFacts: [], uncertain: [] }],
      ocrText: '1+1=?', knowledge: [], visionAnswer: '2', visionExplain: '相加',
      visionSteps: ['1+1=2'], referenceAnswer: '', questionCount: 1
    },
    visionProvider: 'cloudbase-ai', visionModel: 'deepseek-flash'
  };
  assert.strictEqual(roundTrip(ready, 'vision_ready', 'charged'), true,
    'vision_ready 签名必须自洽');
  // ③ 历史旧 job（vision: null）必须仍然有效——线上已有存量数据
  assert.strictEqual(roundTrip({ ...base, vision: null }, 'vision_running', 'charged'), true,
    '历史 vision:null 的 job 签名必须仍然有效（向后兼容）');
}

// ⑦ 答案归一化：模型把答案放进数组/对象/别名字段时不得被静默清空。
// 事故现象：cleanString 对对象/数组返回空串（index.js:266），于是
// `answer: ["第1题：2","第2题：3"]` 这类合法输出被清成 ''，前端只看到"解答完题没有答案"。
{
  const N = AI._normalizeAnswerValue;
  // 字符串原样
  assert.strictEqual(N({ answer: 'x=1' }), 'x=1');
  // 数组 → 逐行拼接（多题常见形态）
  assert.strictEqual(N({ answer: ['第1题：2', '第2题：3'] }), '第1题：2\n第2题：3');
  // 对象 → 按题号排序输出「k：v」
  assert.strictEqual(N({ answer: { 2: '3', 1: '2' } }), '1：2\n2：3');
  // 数字/布尔也当答案
  assert.strictEqual(N({ answer: 42 }), '42');
  // 主字段为空时回退别名
  assert.strictEqual(N({ answer: '', answers: ['a', 'b'] }), 'a\nb');
  assert.strictEqual(N({ finalAnswer: 'C' }), 'C');
  // 主字段有值时别名不得覆盖
  assert.strictEqual(N({ answer: '主', answers: ['别'] }), '主');
  // 全空 / 非对象 → ''
  assert.strictEqual(N({}), '');
  assert.strictEqual(N({ answer: null }), '');
  assert.strictEqual(N(null), '');
  // 纯嵌套对象（没法当答案读）→ ''
  assert.strictEqual(N({ answer: { a: { b: 1 } } }), '');
}

// ⑧ 从文本抠答案：剥结构性前缀 + 截到首个句末标点 + 长度保护
{
  const D = AI._deriveAnswerFromText;
  // 剥「所以/因此/答案为/步骤N：/第N题：」等前缀，只留结论本体。
  // 前缀可叠加，逐轮剥离（最多 3 轮）：「因此，答案为 5。」→「答案」+「为」都被剥掉 →「5。」
  assert.strictEqual(D('所以选 D。因为……'), '选 D。');
  assert.strictEqual(D('第1题：x=1。后面还有'), 'x=1。');
  assert.strictEqual(D('因此，答案为 5。'), '5。');
  assert.strictEqual(D('步骤2：先配方再求顶点。后面的话'), '先配方再求顶点。');
  // 「结论是X」里的「结论」+「是」属结构性前缀，剥掉后正好是答案本体
  assert.strictEqual(D('结论是四十二'), '四十二');
  // 幂等：再抠一次不改变结果
  assert.strictEqual(D(D('因此，答案为 5。')), '5。');
  // 空 / 过短视为无料
  assert.strictEqual(D(''), '');
  assert.strictEqual(D('   '), '');
  assert.strictEqual(D('a'), '', '过短（<2 字符）视为无料');
  // 无句末标点时整段保留，并按 max 截断
  assert.strictEqual(D('x'.repeat(500), 20).length, 20, 'max 必须生效');
  assert.ok(D('求最小值', 100).length > 0, '无标点的结论要保留');
}

console.log('ai-vision-save-guard ok');
