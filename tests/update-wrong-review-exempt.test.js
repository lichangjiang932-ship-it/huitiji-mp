// update-wrong-review-exempt.test.js · P0 修复回归
// 复习状态推进（仅含 REVIEW_ONLY_FIELDS）必须豁免 VIP 门禁——
// 试用结束/非会员仍能复习已有错题（兑现「已保存错题可复习」承诺）；
// 含任一编辑/AI 字段则过门禁。
const assert = require('assert');
const Module = require('module');

const calls = [];
let gateActive = true;   // 模拟「试用已结束」：门禁拦截

const fakeDb = {
  command: { inc: (v) => ({ $inc: v }) },
  serverDate: () => new Date(),
  collection() {
    return {
      where() {
        return { update: async ({ data }) => { calls.push('update:' + Object.keys(data).sort().join(',')); return { stats: { updated: 1 } }; } };
      }
    };
  }
};

const origLoad = Module._load;
Module._load = function (request, parent, ...rest) {
  if (request === 'wx-server-sdk') {
    return {
      init: () => {}, DYNAMIC_CURRENT_ENV: 'env',
      database: () => fakeDb,
      getWXContext: () => ({ OPENID: 'U1' })
    };
  }
  // 拦截 _shared 依赖，给确定行为
  if (/_shared\/vip-gate$/.test(request)) {
    return { requireVipOrTrial: async () => (gateActive ? { ok: false, code: 'vip_required', msg: '试用已结束' } : null) };
  }
  if (/_shared\/account-guard$/.test(request)) return { guardNotDeleting: async () => null, assertNotDeleting: async () => {} };
  if (/_shared\/rate-limit$/.test(request)) return { allow: async () => true };
  if (/_shared\/text-sec$/.test(request)) {
    return { sanitize: (v) => String(v == null ? '' : v), check: async () => ({ ok: true }) };
  }
  if (/_shared\/clamp$/.test(request)) {
    return {
      clampField: (k, v) => Number(v) || 0,
      isIncBlocked: () => false,
      RANGES: { practiced: [0, 9999] }
    };
  }
  return origLoad.call(this, request, parent, ...rest);
};

const mod = require('../cloudfunctions/updateWrong/index.js');

(async () => {
  // 字段清单自检：REVIEW_ONLY_FIELDS 全部在 ALLOWED 内（否则豁免了也写不进库）
  for (const f of mod._REVIEW_ONLY_FIELDS) {
    assert.ok(mod._ALLOWED.includes(f), `复习字段 ${f} 必须在 ALLOWED 白名单内`);
  }

  // 用例 1（核心）：试用已结束，纯复习 patch → 豁免门禁，正常更新
  gateActive = true;
  calls.length = 0;
  const r1 = await mod.main({ id: 'W1', patch: {
    practiced: 3, mastery: 60, lastCorrect: true, lastPracticeAt: Date.now(),
    lastReviewedAt: 'x', nextReviewAt: 'y', reviewIntervalIndex: 2
  } });
  assert.strictEqual(r1.ok, true, '纯复习字段在试用结束后仍应成功更新（豁免门禁），实际：' + JSON.stringify(r1));
  assert.ok(calls.some(c => c.startsWith('update:')), '应真正写库');

  // 用例 2：试用已结束，含编辑字段（errorType）→ 过门禁被拦
  gateActive = true;
  calls.length = 0;
  const r2 = await mod.main({ id: 'W1', patch: { practiced: 4, errorType: 'concept' } });
  assert.strictEqual(r2.ok, false, '含 errorType 应过门禁');
  assert.strictEqual(r2.code, 'vip_required', '应返回 vip_required，实际：' + JSON.stringify(r2));
  assert.ok(!calls.length, '被门禁拦截时不应写库');

  // 用例 3：试用已结束，含 AI 回写字段（aiAnswer）→ 过门禁被拦
  gateActive = true;
  const r3 = await mod.main({ id: 'W1', patch: { aiAnswer: 'xxx', knowledge: ['a'] } });
  assert.strictEqual(r3.code, 'vip_required', 'AI 回写应过门禁');

  // 用例 4：会员/试用期内（门禁放行），编辑字段正常更新
  gateActive = false;
  calls.length = 0;
  const r4 = await mod.main({ id: 'W1', patch: { errorType: 'careless', difficulty: 3 } });
  assert.strictEqual(r4.ok, true, '门禁放行时编辑字段应成功');

  // 用例 5：inc 复习字段（practiced+1）也豁免
  gateActive = true;
  calls.length = 0;
  const r5 = await mod.main({ id: 'W1', inc: { practiced: 1 } });
  assert.strictEqual(r5.ok, true, 'inc practiced（纯复习）应豁免门禁');

  // 用例 6：空 patch 不误豁免（touchedKeys 为空 → 不算 reviewOnly → 过门禁）
  gateActive = true;
  const r6 = await mod.main({ id: 'W1', patch: {} });
  assert.strictEqual(r6.code, 'vip_required', '空 patch 不应被当成复习豁免');

  // 用例 7：不能把他人的 fileID 挂到自己的错题，再借删除云函数越权删文件
  gateActive = false;
  calls.length = 0;
  const r7 = await mod.main({ id: 'W1', patch: { figureFileID: 'cloud://env/quark-figure/OTHER/x.jpg' } });
  assert.strictEqual(r7.ok, false);
  assert.strictEqual(r7.code, 'path_not_owned');
  assert.ok(!calls.length, '越权 fileID 不得写库');

  // 用例 8：真实本人前缀可写；inc 中的文本/fileID 字段被忽略
  const r8 = await mod.main({ id: 'W1', patch: { figureFileID: 'cloud://env/quark-figure/U1/x.jpg' } });
  assert.strictEqual(r8.ok, true);
  calls.length = 0;
  const r9 = await mod.main({ id: 'W1', inc: { practiced: 1, aiAnswer: 1, imageFileID: 1 } });
  assert.strictEqual(r9.ok, true);
  assert.ok(calls.some(c => c.includes('practiced')));
  assert.ok(calls.every(c => !c.includes('aiAnswer') && !c.includes('imageFileID')),
    'inc only allows numeric review counters');

  console.log('update-wrong review-exempt ok');
})().catch(e => { console.error(e); process.exit(1); });
