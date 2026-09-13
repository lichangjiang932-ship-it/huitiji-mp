// tests/generate-paper-render-cap.test.js
//
// 回归护栏：generatePaper 的每日渲染配额（2026-09 审计 P2——PDF 渲染 + 批量图片下载
// 是成本放大点，原先仅 3s/2 限速 + VIP 门，单账号理论上可日刷数万次）。
// 钉死三件事：
//   1. 超限返回 render_over_limit（前端 err-msg 字典已收口），且发生在渲染之前
//   2. paper 不存在时不占配额（先拉 paper 再扣费）
//   3. PAPER_RENDER_DAILY_LIMIT=0 显式关闭后完全不扣
//
// 注意：generatePaper 的 vip-gate 是 main 内**懒加载** require，require 拦截必须
// 覆盖到 main() 调用全程（不能 require 完 index.js 就还原），否则加载的是真
// vip-gate，会对简化 db 抛错 fail-closed 成 access_check_failed。
const assert = require('assert');
const path = require('path');
const Module = require('module');

const OPENID = 'oMINE';

function makeDb(state) {
  return {
    command: { in: () => ({}), neq: () => ({}) },
    serverDate: () => new Date(),
    collection(name) {
      return {
        doc(id) {
          return { get: async () => ({ data: (state[name] || {})[id] || null }) };
        },
        where() {
          return {
            limit() { return this; },
            orderBy() { return this; },
            get: async () => ({ data: [] }),
            count: async () => ({ total: 0 }),
            update: async () => ({ stats: { updated: 1 } })
          };
        }
      };
    }
  };
}

function loadGp(state, { chargeResult, uploadFail } = {}) {
  const charges = [];
  const refunds = [];
  const db = makeDb(state);
  const orig = Module.prototype.require;
  const patched = function (id) {
    if (id === 'wx-server-sdk') {
      return {
        DYNAMIC_CURRENT_ENV: 'dynamic',
        init: () => {},
        database: () => db,
        getWXContext: () => ({ OPENID }),
        uploadFile: uploadFail ? async () => { throw new Error('storage down'); } : async () => ({ fileID: 'cloud://env-x/papers/x.pdf' }),
        deleteFile: async () => ({})
      };
    }
    if (id === './_shared/account-guard') return { guardNotDeleting: async () => null };
    if (id === './_shared/rate-limit') return { allow: async () => true };
    if (id === './_shared/vip-gate') return { requireVipOrTrial: async () => null };
    if (id === './_shared/quota') {
      return {
        chargeDailyQuota: async (db2, opts) => {
          charges.push(opts);
          return chargeResult || { ok: true, limit: 200, used: 1 };
        }
      };
    }
    if (id === './_shared/quota-refund') {
      return { refund: async (db2, openid, date, idemKey, opts) => { refunds.push({ openid, idemKey, opts }); return { ok: true, refunded: true }; } };
    }
    return orig.apply(this, arguments);
  };
  Module.prototype.require = patched;
  delete require.cache[require.resolve(path.join(__dirname, '..', 'cloudfunctions', 'generatePaper', 'index.js'))];
  const gp = require(path.join(__dirname, '..', 'cloudfunctions', 'generatePaper', 'index.js'));
  // 不在这里还原：main 内懒加载的 vip-gate 也要吃到 stub。由调用方 finally 里 restore()。
  return {
    gp, charges, refunds,
    restore() { Module.prototype.require = orig; }
  };
}

const PAPER = {
  _id: 'p1', _openid: OPENID, title: '测试卷', count: 0, wrongIds: [],
  settings: { size: 'A4', cols: 1, withImage: false }
};

(async () => {
  let restoreAll;
  try {
    // 1. 超限：render_over_limit，且扣减尝试发生在渲染之前
    {
      delete process.env.PAPER_RENDER_DAILY_LIMIT;
      const ctx = loadGp(
        { papers: { p1: { ...PAPER } } },
        { chargeResult: { ok: false, code: 'quota_exhausted', msg: '今日额度已用完 (200)' } }
      );
      restoreAll = ctx.restore;
      const r = await ctx.gp.main({ paperId: 'p1' });
      assert.strictEqual(r.ok, false);
      assert.strictEqual(r.code, 'render_over_limit', `got ${JSON.stringify(r)}`);
      assert.strictEqual(ctx.charges.length, 1);
      assert.strictEqual(ctx.charges[0].key, 'render', '必须走独立 render 桶，不能蹭 compose/ai 桶');
      assert.strictEqual(ctx.refunds.length, 0, '未扣成功就没有退款一说');
    }

    // 2. paper 不存在时必须在拉 paper 阶段短路（不占配额）
    {
      delete process.env.PAPER_RENDER_DAILY_LIMIT;
      const ctx = loadGp({ papers: {} });
      restoreAll = ctx.restore;
      const r = await ctx.gp.main({ paperId: 'ghost' });
      assert.strictEqual(r.ok, false);
      assert.strictEqual(r.code, 'not_found');
      assert.strictEqual(ctx.charges.length, 0, 'paper 都不存在，不允许扣渲染配额');
    }

    // 3. PAPER_RENDER_DAILY_LIMIT=0：显式关闭，完全不扣（也绝不会返 render_over_limit）
    {
      process.env.PAPER_RENDER_DAILY_LIMIT = '0';
      const ctx = loadGp({ papers: { p1: { ...PAPER } } });
      restoreAll = ctx.restore;
      const r = await ctx.gp.main({ paperId: 'p1' });
      assert.strictEqual(ctx.charges.length, 0, '限额 0 应整体跳过扣费');
      assert.notStrictEqual(r.code, 'render_over_limit');
    }
  } finally {
    delete process.env.PAPER_RENDER_DAILY_LIMIT;
    if (restoreAll) restoreAll();
  }

  console.log('generate-paper-render-cap ok');
})().catch(e => { console.error(e); process.exit(1); });
