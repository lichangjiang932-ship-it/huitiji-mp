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

restore();
console.log(`ai-json-repair ok (${pass} cases)`);
