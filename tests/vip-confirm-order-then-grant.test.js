// vip-confirm-order-then-grant.test.js · P0-C 守门
// 校验 vipOrder.confirm 的三个不变量：
// 1) 顺序：先 users.update(vip 字段) 再 vipOrders.update(status:paid)
// 2) 幂等：order.status==='paid' → 不再写库，返回 alreadyPaid
// 3) 回滚：users.update 失败 → throw VIP_GRANT_FAILED，订单保持 pending（不能 mark paid）
const assert = require('assert');
const Module = require('module');

const calls = [];

const fakeUser = { _id: 'USER_DOC_1', _openid: 'U1', vipExpireAt: null };

function makeDocApi(name, id) {
  return {
    get: async () => {
      calls.push(`${name}.get:${id}`);
      if (name === 'vipOrders' && id === 'ORD_PENDING') {
        return { data: { _id: id, _openid: 'U1', status: 'pending', planId: 'year', createdAt: new Date() } };
      }
      if (name === 'vipOrders' && id === 'ORD_PAID') {
        return { data: { _id: id, _openid: 'U1', status: 'paid', planId: 'year', paidAt: new Date(1700000000000) } };
      }
      return { data: null };
    },
    update: async ({ data }) => {
      calls.push(`${name}.update:${id}:${Object.keys(data).sort().join(',')}`);
      if (name === 'users' && data && 'vipExpireAt' in data && process.env.FAIL_USER_UPDATE === '1') {
        throw new Error('mock users.update fail');
      }
      return { stats: { updated: 1 } };
    },
    remove: async () => ({ stats: { removed: 1 } })
  };
}

const fakeDb = {
  command: {
    lt: (v) => ({ $lt: v }),
    gt: (v) => ({ $gt: v }),
    neq: (v) => ({ $neq: v }),
    inc: (v) => ({ $inc: v })
  },
  serverDate: () => new Date(),
  collection(name) {
    return {
      doc: (id) => makeDocApi(name, id),
      where: (cond) => ({
        field: () => ({
          limit: () => ({ get: async () => ({ data: [] }) })
        }),
        limit: () => ({
          get: async () => {
            calls.push(`${name}.where.get:${JSON.stringify(cond)}`);
            if (name === 'users' && cond && cond._openid === 'U1') {
              return { data: [fakeUser] };
            }
            return { data: [] };
          }
        }),
        get: async () => ({ data: [] })
      }),
      add: async ({ data: _data }) => {
        calls.push(`${name}.add`);
        return { _id: 'NEW_' + name };
      }
    };
  }
};

const origLoad = Module._load;
Module._load = function (request, parent, ...rest) {
  if (request === 'wx-server-sdk') {
    return {
      init: () => {},
      DYNAMIC_CURRENT_ENV: 'env',
      database: () => fakeDb,
      getWXContext: () => ({ OPENID: 'U1' })
    };
  }
  return origLoad.call(this, request, parent, ...rest);
};

process.env.ALLOW_MOCK_CONFIRM = '1';

const vipMod = require('../cloudfunctions/vipOrder/index.js');

(async () => {
  // 用例 1：confirm pending → 顺序必须为 users.update 在 vipOrders.update 之前
  calls.length = 0;
  const res1 = await vipMod.main({ op: 'confirm', orderId: 'ORD_PENDING' });
  assert.strictEqual(res1.ok, true, 'confirm pending 应 ok，得到：' + JSON.stringify(res1));
  const usersUpdateIdx = calls.findIndex(c => c.startsWith('users.update'));
  const ordersUpdateIdx = calls.findIndex(c => c.startsWith('vipOrders.update:ORD_PENDING'));
  assert.ok(usersUpdateIdx >= 0, 'users.update 必须被调用，calls=' + calls.join('|'));
  assert.ok(ordersUpdateIdx >= 0, 'vipOrders.update 必须被调用，calls=' + calls.join('|'));
  assert.ok(usersUpdateIdx < ordersUpdateIdx,
    `顺序错：users.update(${usersUpdateIdx}) 必须早于 vipOrders.update(${ordersUpdateIdx})。calls=` + calls.join('|'));

  // 用例 2：幂等 — 已 paid 订单不再写库，返回 alreadyPaid
  calls.length = 0;
  const res2 = await vipMod.main({ op: 'confirm', orderId: 'ORD_PAID' });
  assert.strictEqual(res2.ok, true, '幂等返回应 ok');
  assert.ok(res2.alreadyPaid, '已 paid 订单应返回 alreadyPaid: true，得到：' + JSON.stringify(res2));
  const anyUpdate = calls.find(c => /\.update:/.test(c));
  assert.strictEqual(anyUpdate, undefined, '幂等路径不应触发任何 update，calls=' + calls.join('|'));

  // 用例 3：users.update 失败 → throw VIP_GRANT_FAILED，不能 mark order paid
  calls.length = 0;
  process.env.FAIL_USER_UPDATE = '1';
  let threw = null;
  try {
    await vipMod.main({ op: 'confirm', orderId: 'ORD_PENDING' });
  } catch (e) {
    threw = e;
  }
  delete process.env.FAIL_USER_UPDATE;
  assert.ok(threw, '权益失败应 throw，但没 throw');
  assert.strictEqual(threw.code, 'VIP_GRANT_FAILED',
    `应抛 VIP_GRANT_FAILED，实际：${threw && (threw.code || threw.message)}`);
  const ordersUpdateAfterFail = calls.find(c => c.startsWith('vipOrders.update:ORD_PENDING'));
  assert.strictEqual(ordersUpdateAfterFail, undefined,
    '权益失败时不能标 order paid，calls=' + calls.join('|'));

  // eslint-disable-next-line no-console
  process.stdout.write('PASS vip-confirm-order-then-grant\n');
})().catch(e => {
  process.stderr.write('FAIL ' + (e && (e.stack || e)) + '\n');
  process.exit(1);
});
