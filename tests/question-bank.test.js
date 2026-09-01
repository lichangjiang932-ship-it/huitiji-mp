// question-bank.test.js · 共享题库
//  ① question-bank 纯函数：hash 去重口径
//  ② addToBank：命中去重 +1 / 未命中 add / 过短拒 / 内容风险拒
//  ③ aiAnalyzeWrong：answerMatch / errorType 归一化（枚举外归空）
const assert = require('assert');
const Module = require('module');

// ① 纯函数：question-bank.js 只 require ./text-sec + crypto，可直接 require（不碰 wx-server-sdk）
const QB = require('../cloudfunctions/common/lib/question-bank.js');
assert.strictEqual(typeof QB.bankHash, 'function', 'bankHash 应导出');
assert.strictEqual(typeof QB.addToBank, 'function', 'addToBank 应导出');

// 规范化（去空白 + 小写 + NFKC）后相同 → 同 hash；学科不同 → 不同 hash
const h1 = QB.bankHash('一元二次方程 x^2-5x+6=0', '数学');
const h2 = QB.bankHash('  一元二次方程\nx^2-5x+6=0  ', '数学');
assert.strictEqual(h1, h2, '空白差异应得同一 hash（去重）');
assert.notStrictEqual(h1, QB.bankHash('一元二次方程 x^2-5x+6=0', '物理'), '学科不同应不同 hash');

// mock db：existing 控制 where().limit().get() 是否命中
function mockDb(existing) {
  const calls = { added: null, updatedId: null };
  return {
    _calls: calls,
    command: { inc: (n) => ({ __inc: n }) },
    serverDate: () => new Date(),
    collection() {
      return {
        where() { return { limit() { return { get: async () => ({ data: existing ? [existing] : [] }) }; } }; },
        doc(id) { return { update: async () => { calls.updatedId = id; return {}; } }; },
        add: async ({ data }) => { calls.added = data; return { _id: 'NEW' }; }
      };
    }
  };
}
const cloudSec = { openapi: { security: { msgSecCheck: async () => ({}) } } };
const LONG_Q = '一道足够长的题目原文用于入库测试';

(async () => {
  // 默认关闭：没有显式环境开关不得自动共享。
  {
    delete process.env.AUTO_SHARE_QUESTION_BANK;
    const db = mockDb(null);
    const r = await QB.addToBank(db, cloudSec, { openid: 'o1', questionText: LONG_Q, subject: '数学', answer: '42' });
    assert.strictEqual(r.ok, false);
    assert.strictEqual(r.code, 'sharing_disabled');
    assert.strictEqual(db._calls.added, null);
  }
  process.env.AUTO_SHARE_QUESTION_BANK = '1';

  // 命中已有 → verifiedCount +1，不再 add
  {
    const db = mockDb({ _id: 'EX1' });
    const r = await QB.addToBank(db, cloudSec, { openid: 'o1', questionText: LONG_Q, subject: '数学', answer: '42' });
    assert.strictEqual(r.ok, true);
    assert.strictEqual(r.deduped, true, '命中应 deduped');
    assert.strictEqual(db._calls.added, null, '命中不应再 add');
    assert.strictEqual(db._calls.updatedId, 'EX1', '命中应 update 原 doc 计数');
  }
  // 未命中 → add 一条（写 hash / subject / verifiedCount:1）
  {
    const db = mockDb(null);
    const r = await QB.addToBank(db, cloudSec, { openid: 'o1', questionText: LONG_Q, subject: '数学', answer: '42', aiExplain: '因为…' });
    assert.strictEqual(r.ok, true);
    assert.ok(!r.deduped);
    assert.ok(db._calls.added, '未命中应 add');
    assert.strictEqual(db._calls.added.subject, '数学');
    assert.strictEqual(db._calls.added.verifiedCount, 1);
    assert.ok(db._calls.added.hash, '应写 hash');
  }
  // 题目过短 / 无答案 → 不入库
  {
    const db = mockDb(null);
    assert.strictEqual((await QB.addToBank(db, cloudSec, { openid: 'o1', questionText: '短', subject: '数学', answer: '1' })).ok, false, '过短应拒');
    assert.strictEqual((await QB.addToBank(db, cloudSec, { openid: 'o1', questionText: LONG_Q, subject: '数学', answer: '' })).ok, false, '无答案应拒');
    assert.strictEqual(db._calls.added, null, '被拒不应入库');
  }

  // 同一用户重复验证同一题，不重复增加 verifiedCount。
  {
    const db = mockDb({ _id: 'EX2', contributor: 'o1', verifiedCount: 3 });
    const r = await QB.addToBank(db, cloudSec, { openid: 'o1', questionText: LONG_Q, subject: '数学', answer: '42' });
    assert.strictEqual(r.repeatedVerifier, true);
    assert.strictEqual(db._calls.updatedId, null);
  }
  // 内容风险（msgSecCheck 抛 risky）→ content_blocked，不入库
  {
    const db = mockDb(null);
    const cloudRisky = { openapi: { security: { msgSecCheck: async () => { throw new Error('risky 87014'); } } } };
    const r = await QB.addToBank(db, cloudRisky, { openid: 'o1', questionText: LONG_Q, subject: '数学', answer: '42' });
    assert.strictEqual(r.ok, false);
    assert.strictEqual(r.code, 'content_blocked');
    assert.strictEqual(db._calls.added, null, '命中风险不应入库');
  }

  // ③ aiAnalyzeWrong 归一化：patchRequire 屏蔽 wx-server-sdk / node-fetch
  const original = Module.prototype.require;
  Module.prototype.require = function (id) {
    if (id === 'wx-server-sdk') {
      return {
        DYNAMIC_CURRENT_ENV: 'test', init() {},
        getWXContext() { return { OPENID: 'o' }; },
        database() { return { command: {}, collection() { return {}; } }; }
      };
    }
    if (id === 'node-fetch') return () => Promise.reject(new Error('no net'));
    return original.apply(this, arguments);
  };
  try {
    delete require.cache[require.resolve('../cloudfunctions/aiAnalyzeWrong/index.js')];
    const ai = require('../cloudfunctions/aiAnalyzeWrong/index.js');
    assert.strictEqual(typeof ai._normalizeAnswerMatch, 'function', '_normalizeAnswerMatch 应导出');
    assert.strictEqual(typeof ai._normalizeErrorType, 'function', '_normalizeErrorType 应导出');
    assert.strictEqual(ai._normalizeAnswerMatch('match'), 'match');
    assert.strictEqual(ai._normalizeAnswerMatch('MISMATCH'), 'mismatch', '大小写不敏感');
    assert.strictEqual(ai._normalizeAnswerMatch('maybe'), '', '枚举外归空');
    assert.strictEqual(ai._normalizeErrorType('careless'), 'careless');
    assert.strictEqual(ai._normalizeErrorType('粗心'), '', '非枚举 id 归空');
  } finally {
    Module.prototype.require = original;
  }

  delete process.env.AUTO_SHARE_QUESTION_BANK;

  console.log('question-bank ok');
})().catch((e) => { console.error(e); process.exit(1); });
