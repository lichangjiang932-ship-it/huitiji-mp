// TDD：format-math 的 splitQuestions —— 把 AI 多题答案/讲解的长字符串
// 切成结构化分段 [{no, text}]，前端按题分块渲染（修复"一堆文字堆在一起，没排版"）。
// 单题（最常见）必须保持 1 段、no 为空，行为零回归。
const assert = require('assert');
const path = require('path');
const FM = require(path.join(__dirname, '..', 'miniprogram', 'utils', 'format-math.js'));

assert.strictEqual(typeof FM.splitQuestions, 'function', 'splitQuestions 应导出');

// --- 单题：不应被切，返回单段，no 为空 ---
{
  const r = FM.splitQuestions('这道题答案是 42，因为 x=6, y=7。');
  assert.strictEqual(r.length, 1, '单题应只有 1 段');
  assert.strictEqual(r[0].no, '', '单题 no 应为空');
  assert.ok(r[0].text.includes('42'), '单题文本应保留');
}

// --- 空/非字符串：返回 [] ---
assert.deepStrictEqual(FM.splitQuestions(''), [], '空串返回 []');
assert.deepStrictEqual(FM.splitQuestions(null), [], 'null 返回 []');
assert.deepStrictEqual(FM.splitQuestions(undefined), [], 'undefined 返回 []');

// --- 多题：换行 "1. ... \n2. ..." ---
{
  const r = FM.splitQuestions('1. 第一题答案 A\n2. 第二题答案 B\n3. 第三题答案 C');
  assert.strictEqual(r.length, 3, '应切成 3 段');
  assert.strictEqual(r[0].no, '1');
  assert.strictEqual(r[1].no, '2');
  assert.strictEqual(r[2].no, '3');
  assert.ok(r[0].text.includes('第一题答案 A'));
  assert.ok(!r[0].text.startsWith('1.'), 'text 不应再带题号前缀（前端单独渲染 no）');
  assert.ok(r[2].text.includes('第三题答案 C'));
}

// --- 多题：无换行，同一行 "1. ... 2. ..." ---
{
  const r = FM.splitQuestions('1. 答案是甲 2. 答案是乙 3. 答案是丙');
  assert.strictEqual(r.length, 3, '同行多题也应切成 3 段');
  assert.strictEqual(r[0].no, '1');
  assert.ok(r[0].text.includes('答案是甲'));
  assert.ok(r[1].text.includes('答案是乙'));
}

// --- 多题：「第N题」前缀 ---
{
  const r = FM.splitQuestions('第1题：选 A，因为对称。第2题：选 B。');
  assert.strictEqual(r.length, 2, '第N题 应切成 2 段');
  assert.strictEqual(r[0].no, '1');
  assert.strictEqual(r[1].no, '2');
  assert.ok(r[0].text.includes('选 A'));
  assert.ok(!/^第1题/.test(r[0].text), 'text 不应再带「第1题」前缀');
}

// --- 中文标点变体：全角点「1．」、顿号「1、」 ---
{
  const r = FM.splitQuestions('1． 甲\n2、 乙');
  assert.strictEqual(r.length, 2, '全角点/顿号也应识别');
  assert.strictEqual(r[0].no, '1');
  assert.strictEqual(r[1].no, '2');
}

// --- 防误切：小数 / 章节号 "3.14" 不应被当题号 ---
{
  const r = FM.splitQuestions('圆周率约等于 3.14，所以答案接近 9.42。');
  assert.strictEqual(r.length, 1, '句中的小数不应触发分段');
  assert.strictEqual(r[0].no, '');
}

// --- 题号必须递增/接近递增才认多题，避免把列举 "1. 2. 5." 之类乱编号误判 ---
// 这里给规范递增，确保正常多题稳定切
{
  const r = FM.splitQuestions('1. a\n2. b');
  assert.strictEqual(r.length, 2);
}

// --- R1 覆盖盲区补：单题但 explain 是「1. 2. 3.」分步 —— splitQuestions 会拆，
//     但上层 _buildAiBlocks 只看 answer 是否多题（详见 detail-buildaiblocks-multi.test.js）。
//     这里锁住 splitQuestions 本身对「分步文本」的确会识别为多段（由调用方决定用不用）。
{
  const r = FM.splitQuestions('1. 设未知数 2. 列方程 3. 解得 x=4');
  assert.strictEqual(r.length, 3, '分步文本 splitQuestions 本身识别为 3 段');
}

// --- R4：带引言的多题（冒号/逗号/右括号开头）应能拆，且不丢字 ---
{
  const r = FM.splitQuestions('解：1. 甲 2. 乙');
  assert.strictEqual(r.length, 2, 'R4: 「解：1. … 2. …」应拆成 2 段');
  assert.strictEqual(r[0].no, '1');
  assert.strictEqual(r[1].no, '2');
  assert.ok(r[0].text.includes('甲'), '首段含甲');
  assert.ok(r[0].text.includes('解：'), 'R4: 前言「解：」应并入首段不丢失');
  assert.strictEqual(r[1].text, '乙');
}
{
  const r = FM.splitQuestions('（答案）1. 甲 2. 乙');
  assert.strictEqual(r.length, 2, 'R4: 「（答案）1.…2.…」也应拆成 2 段');
}

// --- formatList 仍在（不回归）---
assert.strictEqual(typeof FM.format, 'function');
assert.strictEqual(typeof FM.formatList, 'function');

console.log('format-math splitQuestions ok');
