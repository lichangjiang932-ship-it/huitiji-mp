// tests/ai-json-repair.test.js
// fix-ai-unescaped-quote: AI 返回 JSON 解析的三层修复链路覆盖。
// 真实线上 bug: 小米 mimo 在字符串值里写未转义英文双引号
// (例 …符合"是中心对称但不是轴对称"的条件), JSON.parse 在字符串中间提前结束。
// repairUnescapedQuotes 用 in-string state machine + lookahead 救回这种情况;
// tryParseAIJson 统一 直 parse → 截断修复 → 引号修复 三步。
const assert = require('assert');
const Module = require('module');

// 云函数 index.js 顶部 require('wx-server-sdk') 在单测环境不可用, 这里 patch 掉。
// 同时 mock 掉 node-fetch / _shared 里的副作用模块 (cloud.init 等), 避免加载时炸。
function patchRequire(stubMap) {
  const original = Module.prototype.require;
  Module.prototype.require = function (id) {
    if (Object.prototype.hasOwnProperty.call(stubMap, id)) return stubMap[id];
    return original.apply(this, arguments);
  };
  return () => { Module.prototype.require = original; };
}

const cloudStub = {
  DYNAMIC_CURRENT_ENV: 'test',
  init() {},
  getWXContext() { return { OPENID: 'oTEST' }; },
  database() {
    return {
      command: { inc: () => ({}), gt: () => ({}) },
      serverDate() { return new Date(); },
      collection() {
        return {
          doc() {
            return {
              get: () => Promise.resolve({ data: null }),
              update: () => Promise.resolve({}),
              set: () => Promise.resolve({}),
            };
          },
          where() {
            return {
              field: () => ({ orderBy: () => ({ limit: () => ({ get: () => Promise.resolve({ data: [] }) }) }) }),
              limit: () => ({ get: () => Promise.resolve({ data: [] }) }),
              get: () => Promise.resolve({ data: [] }),
              update: () => Promise.resolve({}),
            };
          },
          add: () => Promise.resolve({}),
        };
      },
    };
  },
};

const restore = patchRequire({
  'wx-server-sdk': cloudStub,
  'node-fetch': () => Promise.reject(new Error('no network in unit test')),
});

delete require.cache[require.resolve('../cloudfunctions/aiAnalyzeWrong/index.js')];
const ai = require('../cloudfunctions/aiAnalyzeWrong/index.js');

assert.strictEqual(typeof ai._tryParseAIJson, 'function', '_tryParseAIJson must be exported for unit tests');
assert.strictEqual(typeof ai._repairUnescapedQuotes, 'function', '_repairUnescapedQuotes must be exported for unit tests');
assert.strictEqual(typeof ai._tryRepairTruncatedJson, 'function', '_tryRepairTruncatedJson must still be exported');

let pass = 0;
function step(name, fn) {
  fn();
  pass++;
  console.log(`  ok ${pass} - ${name}`);
}

// ---------------- a) 真实日志: 字符串值内含未转义英文双引号 ----------------
step('a) 修复字符串值内未转义英文双引号 (真实线上 raw)', () => {
  // 来自任务书的真实日志, explain 字段里有 "是中心对称但不是轴对称" 这种内嵌引号。
  // 注意 JSON-in-JS 转义: 我们要在文件里写出 "explain": "…符合"是中心对称…"的条件，选A。"
  // 即两个内嵌英文双引号本身就是非法 JSON。
  const raw = '{\n'
    + ' "title": "对称图形与角的计算两题",\n'
    + ' "subject": "数学",\n'
    + ' "explain": "轴对称图形（有无数条对称轴）。所以只有平行四边形符合"是中心对称但不是轴对称"的条件，选A。"\n'
    + '}';
  // sanity: 原文真的炸
  assert.throws(() => JSON.parse(raw), 'raw should be invalid JSON before repair');

  const r = ai._tryParseAIJson(raw);
  assert.strictEqual(r.ok, true, 'tryParseAIJson should succeed via repairUnescapedQuotes');
  assert.strictEqual(r.truncated, false, 'quote repair is not a truncation');
  assert.strictEqual(r.parsed.title, '对称图形与角的计算两题');
  assert.strictEqual(r.parsed.subject, '数学');
  // 修复后内嵌引号被保留为字符串内容
  assert.ok(r.parsed.explain.includes('是中心对称但不是轴对称'),
    `explain 应保留内嵌词, 实际: ${r.parsed.explain}`);
  assert.ok(r.parsed.explain.endsWith('，选A。'),
    `explain 应完整到结尾, 实际: ${r.parsed.explain}`);
});

// ---------------- b) 已正确转义 \" 不要破坏 ----------------
step('b) 已正确转义的 \\" 原样 parse, 不被误改', () => {
  const raw = JSON.stringify({
    title: '物理题',
    explain: '动能定理 W = ΔE_k, 单位是 "J" (焦耳)。'
  });
  // 这是合法 JSON, 直接 parse 路径就走通了
  const r = ai._tryParseAIJson(raw);
  assert.strictEqual(r.ok, true);
  assert.strictEqual(r.truncated, false);
  assert.strictEqual(r.parsed.title, '物理题');
  assert.strictEqual(r.parsed.explain, '动能定理 W = ΔE_k, 单位是 "J" (焦耳)。');

  // 再单独验 repairUnescapedQuotes 不会破坏合法字符串
  const fixed = ai._repairUnescapedQuotes(raw);
  assert.strictEqual(fixed, raw, 'legal JSON should pass through repairUnescapedQuotes unchanged');
});

// ---------------- c) 截断场景: 旧 truncated 路径仍能修 ----------------
step('c) 截断 JSON (旧 truncated 路径仍工作)', () => {
  // 模拟 max_tokens 切断: explain 写到一半就没了, 没补闭引号 / 闭花括号
  const raw = '{"title":"数学题","subject":"数学","explain":"这道题考查的是分数比较, 1/2 与 ';
  assert.throws(() => JSON.parse(raw));
  const r = ai._tryParseAIJson(raw);
  // 旧 tryRepairTruncatedJson 会把它截到最后一个 `",` 处再补 }, 这里没有这种锚点
  // 所以走"直接补 \"}"分支。要么 truncated 修, 要么彻底失败——两种结果都接受,
  // 但必须不抛, 且如果 ok 则 truncated=true。
  assert.strictEqual(typeof r.ok, 'boolean');
  if (r.ok) {
    assert.strictEqual(r.truncated, true, 'truncated repair should mark truncated=true');
    assert.strictEqual(r.parsed.title, '数学题');
    assert.strictEqual(r.parsed.subject, '数学');
  } else {
    // 退路: 至少返回 raw, 不抛
    assert.ok(typeof r.raw === 'string');
  }

  // 再来一个 truncated 但有 `",` 锚点的标准截断, 必须能修
  const stdTruncated = '{"title":"OK","subject":"数学","knowledge":["a","b"],"explain":"先看条件';
  const r2 = ai._tryParseAIJson(stdTruncated);
  assert.strictEqual(r2.ok, true, 'standard truncated with `",` anchor must be repairable');
  assert.strictEqual(r2.truncated, true);
  assert.strictEqual(r2.parsed.title, 'OK');
  // 截断修复是贪心截到最后一个 `",` 处, 必然丢尾部数据(这里 explain 没了, 数组 b 元素也可能丢);
  // 只断言关键字段保留 + knowledge 至少救回首元素 'a'。
  assert.strictEqual(r2.parsed.subject, '数学');
  assert.ok(Array.isArray(r2.parsed.knowledge) && r2.parsed.knowledge[0] === 'a',
    `knowledge 至少应救回 'a', 实际: ${JSON.stringify(r2.parsed.knowledge)}`);
});

// ---------------- d) markdown 围栏 + 内含引号 双重问题 ----------------
step('d) markdown 围栏 + 内含未转义引号', () => {
  const raw = '```json\n'
    + '{"title":"对称","subject":"数学","explain":"平行四边形符合"中心对称"特征。"}\n'
    + '```';
  const r = ai._tryParseAIJson(raw);
  assert.strictEqual(r.ok, true, '应能同时剥围栏 + 修引号');
  assert.strictEqual(r.parsed.title, '对称');
  assert.strictEqual(r.parsed.subject, '数学');
  assert.ok(r.parsed.explain.includes('中心对称'),
    `explain 应含内嵌"中心对称", 实际: ${r.parsed.explain}`);
});

// ---------------- e) 完全正常 JSON 不动 ----------------
step('e) 完全正常 JSON 走直 parse 分支, 不动结构', () => {
  const obj = {
    title: '一道完美的 JSON',
    subject: '语文',
    knowledge: ['修辞', '记叙'],
    answer: '答案是 B',
    explain: '理由是…',
    steps: ['第一步', '第二步'],
    plan: ['复习', '再练']
  };
  const raw = JSON.stringify(obj);
  const r = ai._tryParseAIJson(raw);
  assert.strictEqual(r.ok, true);
  assert.strictEqual(r.truncated, false, 'normal JSON must not be marked truncated');
  assert.deepStrictEqual(r.parsed, obj);
});

// ---------------- f) 修不了的乱码: 返回 ok:false, 不抛 ----------------
step('f) 完全无法救的乱码: 返回 ok:false 不抛异常', () => {
  const samples = [
    '<<this is not json at all>>',
    '{"unbalanced": [1,2,3',
    '',
    null,
    undefined,
    '{"a":}',
  ];
  for (const s of samples) {
    let r;
    assert.doesNotThrow(() => { r = ai._tryParseAIJson(s); }, `should not throw on: ${String(s).slice(0, 30)}`);
    if (r.ok) {
      // 有些极端 case 可能被某层修复瞎修中 — 那也算合理, 只断言不抛
      continue;
    }
    assert.strictEqual(r.ok, false);
    assert.strictEqual(typeof r.raw, 'string');
  }
});

// ============== P1-D 截断锚点状态机 + 可信度降级 ==============
assert.strictEqual(typeof ai._findLastStructuralStringEnd, 'function',
  '_findLastStructuralStringEnd must be exported');
assert.strictEqual(typeof ai._truncatedResultTrustworthy, 'function',
  '_truncatedResultTrustworthy must be exported');

// ---------------- g) 值内含 `",` 字面量 + 真截断: 锚点不被字符串内逗号误导 ----------------
step('g) 值内 \\", 字面量 + 截断: 不误判闭合, 不丢已闭合字段', () => {
  // explain 截断在半路, 且其值内有一个转义引号紧跟逗号 (\",)。
  // 旧 lastIndexOf('",') 会把锚点落到 explain 字符串内部的那个 `",` → 截出非法 JSON 直接全丢;
  // 新状态机跳过转义, 锚点落在 answer 的结构性闭合处, 至少救回 title/subject/answer。
  const raw = '{"title":"几何对称题","subject":"数学","answer":"选A才正确","explain":"判断依据是\\",符合中心对称';
  assert.throws(() => JSON.parse(raw), 'raw 应是非法 JSON');

  // 自检: 裸 lastIndexOf('",') 锚点确实落在 explain 字符串内部 (盲区), 证明这条用例有区分度
  const naiveIdx = raw.lastIndexOf('",');
  assert.ok(naiveIdx > raw.indexOf('explain'), '裸锚点应落在 explain 内部 (旧算法盲区)');

  let r;
  assert.doesNotThrow(() => { r = ai._tryParseAIJson(raw); });
  assert.strictEqual(r.ok, true, '新锚点应能修出可信结果');
  assert.strictEqual(r.truncated, true, '截断修复应标 truncated');
  assert.strictEqual(r.parsed.title, '几何对称题');
  assert.strictEqual(r.parsed.subject, '数学');
  assert.strictEqual(r.parsed.answer, '选A才正确', 'answer 已闭合, 不应被字符串内逗号截碎丢掉');
});

// ---------------- h) 末尾 \" 转义截断: 状态机正确跳过转义边界 ----------------
step('h) 末尾 \\" 转义边界截断: 不把 \\" 误当结构闭合', () => {
  // explain 写到 …借\"明月\ 时被 max_tokens 切断 (最后一个字符是落单反斜杠/转义引号)。
  // 锚点必须落在前一个结构闭合点 (answer 之后), 不能被 explain 里的 \" 误判为字段结束。
  const raw = '{"title":"古诗","subject":"语文","answer":"答案是《静夜思》","explain":"诗人借\\"明月\\"寄托';
  assert.throws(() => JSON.parse(raw));
  let r;
  assert.doesNotThrow(() => { r = ai._tryParseAIJson(raw); });
  assert.strictEqual(r.ok, true);
  assert.strictEqual(r.truncated, true);
  assert.strictEqual(r.parsed.answer, '答案是《静夜思》', 'answer 应完整救回');
  // explain 被截 → 要么丢, 要么是合法子串; 关键是不抛 + answer 不丢
  if (typeof r.parsed.explain === 'string') {
    assert.ok(!r.parsed.explain.includes(' '), 'explain 若保留必须是合法字符串');
  }
});

// ---------------- i) 中文引号「」+ 中文逗号截断: 不误判 + 残骸降级 ----------------
step('i) 中文引号「」+ 中文逗号截断: 结构化字段救回, 残骸则降级', () => {
  // i-1: explain 用中文引号「」与中文逗号, 截断在中文标点处。
  //   AI 越用中文引号, 旧 `",` 锚点越救不回 (中文逗号 ， ≠ ASCII ,)。
  //   新算法靠结构性 ASCII 锚点, 应救回前面的 knowledge 数组。
  const raw1 = '{"title":"文言文","subject":"语文","knowledge":["实词","句式"],"explain":"作者云「学而时习之，不亦说乎」，后文被截';
  assert.throws(() => JSON.parse(raw1));
  let r1;
  assert.doesNotThrow(() => { r1 = ai._tryParseAIJson(raw1); });
  assert.strictEqual(r1.ok, true, '应能救回结构化交付物 (knowledge)');
  assert.strictEqual(r1.truncated, true);
  assert.ok(Array.isArray(r1.parsed.knowledge) && r1.parsed.knowledge.length === 2,
    `knowledge 数组应完整救回, 实际: ${JSON.stringify(r1.parsed.knowledge)}`);

  // i-2: 截断后只剩 title/subject 骨架 (主体 answer/explain/数组 全被截没) → 不可信, 必须降级。
  //   不能把"有题无解"的残骸当完整结果写库。
  const raw2 = '{"title":"只有标题和学科","subject":"数学","answer":"截';
  assert.throws(() => JSON.parse(raw2));
  let r2;
  assert.doesNotThrow(() => { r2 = ai._tryParseAIJson(raw2); });
  assert.strictEqual(r2.ok, false, '主体被截没的残骸必须降级 (ok:false), 不写库');
  assert.strictEqual(r2.truncated, true, '降级原因是截断, 应带 truncated:true 供前端提示重试');
  assert.strictEqual(typeof r2.raw, 'string', '降级应回带 raw 片段供排障');

  // i-3: 直接单测可信度判定函数边界
  assert.strictEqual(ai._truncatedResultTrustworthy({ title: 'x', subject: '数学' }), false,
    '仅 title/subject 骨架 → 不可信');
  assert.strictEqual(ai._truncatedResultTrustworthy({ title: 'x', answer: '正确答案A' }), true,
    'answer 有实质内容 → 可信');
  assert.strictEqual(ai._truncatedResultTrustworthy({ title: 'x', explain: 'ab' }), false,
    'explain 过短 (<4 字) → 不可信');
  assert.strictEqual(ai._truncatedResultTrustworthy({ title: 'x', steps: ['第一步'] }), true,
    'steps 非空数组 → 可信');
  assert.strictEqual(ai._truncatedResultTrustworthy({ title: 'x', stages: [] }), false,
    '空 stages 数组 → 不可信');
});

restore();
console.log(`ai-json-repair ok (${pass} cases)`);
