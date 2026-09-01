// tests/vip-deliver-notify-auth.test.js
// 行为测试：vipOrder 的 xpay_goods_deliver_notify 发货入口。
// 问题：该分支只按报文形状（Event/MsgType/无 op）识别，且位于 openid 闸门与限流之前 ——
// 小程序端任何用户都能构造这个 event，绕过 confirm 的账号/限流闸门去触发发货。
// 修复后必经三道闸门：来源校验（带用户 OPENID 一律拒，除非在白名单里）→ 按 outTradeNo 限流
// （fail-closed）→ 归属比对（报文带 OpenId 必须与订单 _openid 一致；缺省时用订单自身 _openid 查单）。
// 另：脏订单（planId 不在 PLAN_MAP）过去在 plan.months 上 TypeError → 500 且被无限重推，
// 现在应答 ErrCode:0 停止重推。
const assert = require('assert');
const Module = require('module');
const path = require('path');

const VIP = path.join(__dirname, '..', 'cloudfunctions', 'vipOrder', 'index.js');

function patchRequire(stubMap) {
  const original = Module.prototype.require;
  Module.prototype.require = function (id) {
    if (Object.prototype.hasOwnProperty.call(stubMap, id)) return stubMap[id];
    return original.apply(this, arguments);
  };
  return () => { Module.prototype.require = original; };
}

// scenario: { orders, callerOpenid, rateAllow, queryPaid }
function load(scenario) {
  const state = { granted: [], queried: [], rateKeys: [], users: {} };
  const orders = scenario.orders || [];

  const db = {
    command: { inc: (n) => ({ __op: 'inc', n }), lt: () => ({}), gt: () => ({}), neq: () => ({}) },
    serverDate: () => new Date(),
    collection(name) {
      const api = {
        add: () => Promise.resolve({ _id: 'x' }),
        doc: (id) => ({
          get: () => Promise.resolve({
            data: name === 'vipOrders' ? orders.find(o => o._id === id) || null : (state.users[id] || null)
          }),
          update: ({ data }) => {
            if (name === 'vipOrders') {
              const o = orders.find(x => x._id === id);
              if (o) Object.assign(o, data);
            } else if (name === 'users') {
              state.granted.push(data);
            }
            return Promise.resolve({ stats: { updated: 1 } });
          },
          set: () => Promise.resolve({}),
          remove: () => Promise.resolve({})
        }),
        where: (w) => ({
          limit: () => ({
            get: () => Promise.resolve({
              data: name === 'vipOrders'
                ? orders.filter(o => !w.outTradeNo || o.outTradeNo === w.outTradeNo)
                : []
            })
          }),
          get: () => Promise.resolve({ data: name === 'users' ? [{ _id: 'U_DOC', _openid: 'oOWNER' }] : [] }),
          update: () => Promise.resolve({ stats: { updated: 1 } }),
          count: () => Promise.resolve({ total: 0 })
        })
      };
      return api;
    }
  };

  const restore = patchRequire({
    'wx-server-sdk': {
      DYNAMIC_CURRENT_ENV: 'test',
      init() {},
      getWXContext() { return { OPENID: scenario.callerOpenid || undefined }; },
      database() { return db; }
    },
    './_shared/rate-limit': {
      allow: async (_db, key) => { state.rateKeys.push(key); return scenario.rateAllow !== false; }
    },
    './_shared/ensure-user': { ensureUser: async () => ({ _id: 'U_DOC', _openid: 'oOWNER', vipExpireAt: null }) },
    './_shared/account-guard': { guardNotDeleting: async () => null, assertNotDeleting: async () => {} },
    './xpay.js': {
      getConfig: () => ({ payInfraReady: true, appSecret: 's', env: 'test' }),
      getStableToken: async () => 'TOKEN',
      queryOrder: async (_c, _t, openid, outTradeNo) => {
        state.queried.push({ openid, outTradeNo });
        return { paid: scenario.queryPaid !== false, status: 'SUCCESS' };
      },
      notifyProvideGoods: async () => ({}),
      refundOrder: async () => ({})
    }
  });

  delete require.cache[require.resolve(VIP)];
  const mod = require(VIP);
  restore();
  return { mod, state, orders };
}

const NOTIFY = (extra) => ({
  Event: 'xpay_goods_deliver_notify', MsgType: 'event', OutTradeNo: 'T1', ...extra
});
const pendingOrder = () => ({
  _id: 'O1', _openid: 'oOWNER', outTradeNo: 'T1', status: 'pending', planId: 'year', createdAt: new Date()
});

function withEnv(k, v, fn) {
  const saved = process.env[k];
  if (v === undefined) delete process.env[k]; else process.env[k] = v;
  return Promise.resolve().then(fn).finally(() => {
    if (saved === undefined) delete process.env[k]; else process.env[k] = saved;
  });
}

// ① 来源校验：带用户态调用（伪造推送）必须被拒，且绝不触发发货
async function testClientForgedNotifyRejected() {
  await withEnv('XPAY_NOTIFY_ALLOW_OPENIDS', undefined, async () => {
    const { mod, state } = load({ orders: [pendingOrder()], callerOpenid: 'oATTACKER' });
    const r = await mod.main(NOTIFY());
    assert.strictEqual(r.ErrCode, 0, '伪造推送应答 0，不让微信重推');
    assert.ok(/not callable by client/.test(r.ErrMsg), '应明确标记为客户端不可调用');
    assert.strictEqual(state.granted.length, 0, '伪造推送绝不能发权益');
    assert.strictEqual(state.queried.length, 0, '伪造推送不应消耗 query_order 配额');
    assert.strictEqual(state.rateKeys.length, 0, '来源校验应在限流之前就短路');
  });

  // 订单所有者本人带登录态来打也一样拒 —— 这条路绕过了 confirm 的闸门
  await withEnv('XPAY_NOTIFY_ALLOW_OPENIDS', undefined, async () => {
    const { mod, state } = load({ orders: [pendingOrder()], callerOpenid: 'oOWNER' });
    const r = await mod.main(NOTIFY({ OpenId: 'oOWNER' }));
    assert.strictEqual(r.ErrCode, 0);
    assert.strictEqual(state.granted.length, 0, '即便是订单本人也不得从推送入口自助发货');
  });
}

// 白名单：联调自测用，显式配置才放行
async function testWhitelistedOpenidAllowed() {
  await withEnv('XPAY_NOTIFY_ALLOW_OPENIDS', 'oDEV1, oDEV2', async () => {
    const { mod, state } = load({ orders: [pendingOrder()], callerOpenid: 'oDEV2' });
    const r = await mod.main(NOTIFY());
    assert.strictEqual(r.ErrCode, 0);
    assert.strictEqual(r.ErrMsg, 'ok');
    assert.ok(state.granted.length > 0, '白名单联调账号应能正常走通发货');
  });
}

// 微信侧真实推送：无用户态
async function testRealNotifyGrants() {
  const { mod, state, orders } = load({ orders: [pendingOrder()] });
  const r = await mod.main(NOTIFY());
  assert.strictEqual(r.ErrCode, 0);
  assert.strictEqual(r.ErrMsg, 'ok');
  assert.strictEqual(orders[0].status, 'paid');
  assert.ok(state.granted.length > 0);
  assert.strictEqual(state.queried[0].openid, 'oOWNER',
    '查单必须用订单自身 _openid，而不是报文里的 OpenId');
}

// ② 限流：按 outTradeNo 维度；fail-closed 时应答 1 让微信稍后重推（而不是漏发货）
async function testRateLimited() {
  const { mod, state } = load({ orders: [pendingOrder()], rateAllow: false });
  const r = await mod.main(NOTIFY());
  assert.strictEqual(r.ErrCode, 1, '被限流应答 1，让微信稍后重推，不能吞掉发货');
  assert.ok(/rate limited/.test(r.ErrMsg));
  assert.ok(state.rateKeys[0].indexOf('T1') >= 0, '限流键应按订单号维度，防重放风暴打爆查单配额');
  assert.strictEqual(state.granted.length, 0);
}

// ③ 归属比对：报文带 OpenId 且与订单不符 → 拒
async function testOpenidMismatch() {
  const { mod, state } = load({ orders: [pendingOrder()] });
  const r = await mod.main(NOTIFY({ OpenId: 'oSOMEONE_ELSE' }));
  assert.strictEqual(r.ErrCode, 0);
  assert.ok(/mismatch/.test(r.ErrMsg));
  assert.strictEqual(state.granted.length, 0, '归属不符绝不发权益');
}

// 纵深防御：查单未支付 → 不发货，应答 1 等重推
async function testUnpaidNotGranted() {
  const { mod, state } = load({ orders: [pendingOrder()], queryPaid: false });
  const r = await mod.main(NOTIFY());
  assert.strictEqual(r.ErrCode, 1, '未支付应答 1 等待重推');
  assert.strictEqual(state.granted.length, 0, '不信推送内容，服务端查单未支付就不发权益');
}

// 幂等：已 paid 订单直接 ok，不重复发权益
async function testAlreadyPaidIdempotent() {
  const o = pendingOrder(); o.status = 'paid';
  const { mod, state } = load({ orders: [o] });
  const r = await mod.main(NOTIFY());
  assert.strictEqual(r.ErrCode, 0);
  assert.strictEqual(state.granted.length, 0, '已发货订单重推不得二次续期');
}

// 脏订单：planId 不在 PLAN_MAP → 过去 plan.months TypeError → 500 → 微信无限重推
async function testDirtyPlanIdNoInfiniteRetry() {
  const o = pendingOrder(); o.planId = 'legacy_removed_plan';
  const { mod, state } = load({ orders: [o] });
  const r = await mod.main(NOTIFY());
  assert.strictEqual(r.ErrCode, 0, '脏订单必须应答 0 停止重推，留待人工处理');
  assert.ok(/invalid_plan/.test(r.ErrMsg));
  assert.strictEqual(state.granted.length, 0);
}

// 报文缺 OutTradeNo：静默忽略，不重推
async function testMissingOutTradeNo() {
  const { mod } = load({ orders: [pendingOrder()] });
  const r = await mod.main({ Event: 'xpay_goods_deliver_notify', MsgType: 'event' });
  assert.strictEqual(r.ErrCode, 0);
  assert.ok(/no OutTradeNo/.test(r.ErrMsg));
}

(async () => {
  await testClientForgedNotifyRejected();
  await testWhitelistedOpenidAllowed();
  await testRealNotifyGrants();
  await testRateLimited();
  await testOpenidMismatch();
  await testUnpaidNotGranted();
  await testAlreadyPaidIdempotent();
  await testDirtyPlanIdNoInfiniteRetry();
  await testMissingOutTradeNo();
  console.log('vip deliver-notify auth ok');
})().catch(e => { console.error(e); process.exit(1); });
