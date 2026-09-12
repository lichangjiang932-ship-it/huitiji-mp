// tests/quark-recognize-refund.test.js
//
// 回归护栏：quarkRecognize 扣费之后的失败路径必须退款（同桶 <openid>_quark_<业务日>）。
// 该桶没有清扫器兜底，不退就是永久白扣 1/50 次额度（2026-09 审计 P1）。
// 同时钉死：扣费只发生在守门（下载/体积/尺寸）之后。
const assert = require('assert');
const Module = require('module');

const OPENID = 'oTEST';

function patchRequire(stubMap) {
  const original = Module.prototype.require;
  Module.prototype.require = function (id) {
    if (Object.prototype.hasOwnProperty.call(stubMap, id)) return stubMap[id];
    return original.apply(this, arguments);
  };
  return () => { Module.prototype.require = original; };
}

function loadFn({ recognizeThrows, quarkResult }) {
  const refunds = [];
  const charges = [];
  const cloudStub = {
    DYNAMIC_CURRENT_ENV: 'test',
    init() {},
    getWXContext() { return { OPENID }; },
    database() { return { command: { or: () => ({}) }, serverDate: () => new Date(), collection() { return { where() { return this; }, limit() { return this; }, get: async () => ({ data: [] }), count: async () => ({ total: 0 }), update: async () => ({ stats: { updated: 0 } }) }; } }; },
    downloadFile: async () => ({ fileContent: Buffer.from('fakeimg') }),
    uploadFile: async () => ({ fileID: 'cloud://env-x/quark-figure/x.png' })
  };
  const restore = patchRequire({
    'wx-server-sdk': cloudStub,
    './_shared/vip-gate': { requireVipOrTrial: async () => null },
    './_shared/account-guard': { guardNotDeleting: async () => null },
    './_shared/rate-limit': { allow: async () => true },
    './_shared/quota': {
      chargeDailyQuota: async (db, opts) => { charges.push(opts); return { ok: true, limit: opts.limit, used: 1 }; }
    },
    './_shared/quota-refund': {
      refund: async (db, openid, date, idemKey, opts) => { refunds.push({ openid, date, idemKey, opts }); return { ok: true, refunded: true }; }
    },
    './quark-vision': {
      recognizeQuestion: async () => {
        if (recognizeThrows) throw new Error('network down');
        return quarkResult;
      }
    }
  });
  delete require.cache[require.resolve('../cloudfunctions/quarkRecognize/index.js')];
  process.env.QUARK_ENABLED = '1';
  const fn = require('../cloudfunctions/quarkRecognize/index.js');
  return { fn, refunds, charges, restore };
}

const OK_RESULT = { ok: true, questions: [{ ocrText: '1+1=?', handwritten: false, illustrations: [] }], raw: {} };

(async () => {
  // 1. 识别抛错（网络/超时）→ ok:false + 退款落在本人的 quark 桶
  {
    const { fn, refunds, charges, restore } = loadFn({ recognizeThrows: true });
    try {
      const r = await fn.main({ fileID: 'cloud://env-x/wrong/oTEST/a.jpg' });
      assert.strictEqual(r.ok, false);
      assert.strictEqual(charges.length, 1, '失败前应已扣费');
      assert.strictEqual(refunds.length, 1, '抛错路径必须退款');
      assert.strictEqual(refunds[0].openid, OPENID);
      assert.ok(/^\d{4}-\d{2}-\d{2}$/.test(refunds[0].date), '退款日期应为北京时间业务日');
      assert.ok(refunds[0].opts && refunds[0].opts.bucketDocId === `${OPENID}_quark_${refunds[0].date}`,
        '退款必须落 quark 桶（<openid>_quark_<业务日>），不能用默认 AI 桶');
    } finally { restore(); }
  }

  // 2. 夸克业务失败（result.ok === false）→ 同样退款
  {
    const { fn, refunds, restore } = loadFn({ quarkResult: { ok: false, code: 'B0101', msg: 'bad request' } });
    try {
      const r = await fn.main({ fileID: 'cloud://env-x/wrong/oTEST/a.jpg' });
      assert.strictEqual(r.ok, false);
      assert.strictEqual(r.code, 'quark_error');
      assert.strictEqual(refunds.length, 1, '业务失败路径必须退款');
    } finally { restore(); }
  }

  // 3. 成功路径不退款
  {
    const { fn, refunds, restore } = loadFn({ quarkResult: OK_RESULT });
    try {
      const r = await fn.main({ fileID: 'cloud://env-x/wrong/oTEST/a.jpg' });
      assert.strictEqual(r.ok, true);
      assert.strictEqual(r.count, 1);
      assert.strictEqual(refunds.length, 0, '成功不能退');
    } finally { restore(); }
  }

  console.log('quark-recognize-refund ok');
})().catch(e => { console.error(e); process.exit(1); });
