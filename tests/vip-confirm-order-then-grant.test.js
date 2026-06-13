// vip-confirm-order-then-grant.test.js · P0-C + codex-audit #1 守门
// 校验 vipOrder.confirm 发权益的不变量：
// 1) 顺序：users.update(vip 字段) 必须早于「vipOrders.update 且含 status:'paid'」
//    （granting 标记 grantExpireAt 允许且应该在 users.update 之前——幂等锚点）
// 2) 幂等（已 paid）：order.status==='paid' → 不再写库，返回 alreadyPaid
// 3) 回滚：users.update 失败 → throw VIP_GRANT_FAILED，订单不能标 paid
// 4) 幂等（标 paid 失败重试）：第一次 confirm 权益已发但 status:'paid' 写失败 →
//    第二次 confirm 必须复用订单 grantExpireAt 写同一个到期值，不得二次续期
const assert = require('assert');
const Module = require('module');

const calls = [];
const userExpireWrites = [];   // 捕获每次 users.update 的 vipExpireAt（用例 4 断言不双发）
let failPaidOnce = false;      // 用例 4：第一次 status:'paid' 写入抛错
// 用例 4 的状态化订单（update 会合并进来，模拟真实 DB）
let ord2 = null;
function resetOrd2() {
  ord2 = { _id: 'ORD_STATEFUL', _openid: 'U1', status: 'pending', planId: 'season', createdAt: new Date() };
}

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
      if (name === 'vipOrders' && id === 'ORD_STATEFUL') {
        return { data: { ...ord2 } };
      }
      return { data: null };
    },
    update: async ({ data }) => {
      calls.push(`${name}.update:${id}:${Object.keys(data).sort().join(',')}`);
      if (name === 'users' && data && 'vipExpireAt' in data) {
        if (process.env.FAIL_USER_UPDATE === '1') throw new Error('mock users.update fail');
        userExpireWrites.push(new Date(data.vipExpireAt).getTime());
      }
      if (name === 'vipOrders' && id === 'ORD_STATEFUL') {
        if (data.status === 'paid' && failPaidOnce) {
          failPaidOnce = false;
          throw new Error('mock mark-paid fail');
        }
        Object.assign(ord2, data);   // 状态化：grantExpireAt / status 落到 doc 上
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

const isPaidMark = (c) => c.startsWith('vipOrders.update:') && /(^|,)status(,|$)/.test(c.split(':')[2] || '');

(async () => {
  // 用例 1：confirm pending → users.update 必须早于「含 status 的 vipOrders.update」；
  // granting 标记（grantExpireAt）应在 users.update 之前落到订单（幂等锚点）
  calls.length = 0;
  const res1 = await vipMod.main({ op: 'confirm', orderId: 'ORD_PENDING' });
  assert.strictEqual(res1.ok, true, 'confirm pending 应 ok，得到：' + JSON.stringify(res1));
  const usersUpdateIdx = calls.findIndex(c => c.startsWith('users.update'));
  const paidMarkIdx = calls.findIndex(isPaidMark);
  const grantMarkIdx = calls.findIndex(c => c.startsWith('vipOrders.update:ORD_PENDING') && c.includes('grantExpireAt') && !isPaidMark(c));
  assert.ok(usersUpdateIdx >= 0, 'users.update 必须被调用，calls=' + calls.join('|'));
  assert.ok(paidMarkIdx >= 0, '标 paid 的 vipOrders.update 必须被调用，calls=' + calls.join('|'));
  assert.ok(grantMarkIdx >= 0 && grantMarkIdx < usersUpdateIdx,
    `granting 标记必须在 users.update 之前（幂等锚点），calls=` + calls.join('|'));
  assert.ok(usersUpdateIdx < paidMarkIdx,
    `顺序错：users.update(${usersUpdateIdx}) 必须早于标 paid(${paidMarkIdx})。calls=` + calls.join('|'));

  // 用例 2：幂等 — 已 paid 订单不再写库，返回 alreadyPaid
  calls.length = 0;
  const res2 = await vipMod.main({ op: 'confirm', orderId: 'ORD_PAID' });
  assert.strictEqual(res2.ok, true, '幂等返回应 ok');
  assert.ok(res2.alreadyPaid, '已 paid 订单应返回 alreadyPaid: true，得到：' + JSON.stringify(res2));
  const anyUpdate = calls.find(c => /\.update:/.test(c));
  assert.strictEqual(anyUpdate, undefined, '幂等路径不应触发任何 update，calls=' + calls.join('|'));

  // 用例 3：users.update 失败 → throw VIP_GRANT_FAILED，不能标 paid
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
  const paidAfterFail = calls.find(isPaidMark);
  assert.strictEqual(paidAfterFail, undefined,
    '权益失败时不能标 order paid，calls=' + calls.join('|'));

  // 用例 4（codex-audit #1 回归）：标 paid 失败后重试 confirm，不得二次续期。
  // 第一次：granting 锚点落单 → users 写入 → 标 paid 抛错（吞掉，返回 ok）。
  // 第二次：订单仍 pending 但带 grantExpireAt → 必须写同一个 vipExpireAt → 补标 paid。
  resetOrd2();
  userExpireWrites.length = 0;
  failPaidOnce = true;
  calls.length = 0;
  const r41 = await vipMod.main({ op: 'confirm', orderId: 'ORD_STATEFUL' });
  assert.strictEqual(r41.ok, true, '第一次 confirm（标 paid 失败被吞）仍应 ok：' + JSON.stringify(r41));
  assert.strictEqual(ord2.status, 'pending', '标 paid 失败后订单应仍是 pending');
  assert.ok(ord2.grantExpireAt, 'granting 锚点必须已落到订单');
  const r42 = await vipMod.main({ op: 'confirm', orderId: 'ORD_STATEFUL' });
  assert.strictEqual(r42.ok, true, '第二次 confirm 应 ok：' + JSON.stringify(r42));
  assert.strictEqual(userExpireWrites.length, 2, '两次 confirm 各写一次 users.vipExpireAt');
  assert.strictEqual(userExpireWrites[0], userExpireWrites[1],
    `重试必须写同一个到期值（不双发）：${new Date(userExpireWrites[0]).toISOString()} vs ${new Date(userExpireWrites[1]).toISOString()}`);
  assert.strictEqual(ord2.status, 'paid', '第二次 confirm 应补标 paid');
  assert.strictEqual(r41.expireAt, r42.expireAt, '两次返回的 expireAt 必须一致');

  // eslint-disable-next-line no-console
  process.stdout.write('PASS vip-confirm-order-then-grant\n');
})().catch(e => {
  process.stderr.write('FAIL ' + (e && (e.stack || e)) + '\n');
  process.exit(1);
});
