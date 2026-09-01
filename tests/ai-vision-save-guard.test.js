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

// ② 超预算截断：12 道大题 + 长 steps 必须被压回 512KB 预算内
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
  assert.ok(before > 512 * 1024, `测试数据应超预算，实际 ${before}`);
  const r = AI._truncateVisionForSave(big);
  assert.strictEqual(r.truncated, true, '超预算必须标记 truncated');
  const after = AI._jsonByteLen(r.vision);
  assert.ok(after > 0 && after <= 512 * 1024, `截断后必须在 512KB 预算内，实际 ${after}`);
  assert.ok(r.vision.questions.length <= 5, `截断后题数应 ≤5，实际 ${r.vision.questions.length}`);
}

// ②b 小 vision 原样透传（同一引用，不复制不丢字段）
{
  const small = { problemText: '1+1=?', questions: [{ stem: '1+1=?' }], title: 't' };
  const r = AI._truncateVisionForSave(small);
  assert.strictEqual(r.truncated, false);
  assert.strictEqual(r.vision, small, '未超预算应原样返回同一对象');
}

// ②c 极端大输入走完三档也必须收敛到预算内（不抛错）
{
  const huge = {
    problemText: 'p'.repeat(3 * 1024 * 1024),
    questions: [{ stem: 'q'.repeat(1024 * 1024) }],
    visionSteps: ['s'.repeat(1024 * 1024)],
    visionExplain: 'e'.repeat(1024 * 1024)
  };
  const r = AI._truncateVisionForSave(huge);
  assert.ok(AI._jsonByteLen(r.vision) <= 512 * 1024, '三档截断后必须收敛到预算内');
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

console.log('ai-vision-save-guard ok');
