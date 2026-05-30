// vipOrder: VIP 订单创建与确认（后端 mock，至少保证状态无法被前端直接篡改）
const cloud = require('wx-server-sdk');
cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV });
const db = cloud.database();

// 套餐 ID 用「时长描述」命名，避免 `half` 让人误以为是半年（实际是 1.5 年）。
// 保留 `half` 作为历史别名，老 vipOrders 记录仍可 confirm。
const PLAN_MAP = {
  eighteen: { months: 18, name: '1年半会员' },
  year:     { months: 12, name: '1年会员' },
  season:   { months: 3,  name: '季度会员' },
  half:     { months: 18, name: '1年半会员' }
};

exports.main = async (event) => {
  const { op, planId, orderId } = event;
  const openid = cloud.getWXContext().OPENID;
  if (!openid) return { ok: false, code: 'unauthenticated', msg: '未登录' };

  // P0-5: deleting 账号闸门（状态查询不拦，仅拦 create/confirm）
  if (op === 'create' || op === 'confirm') {
    try { const { assertNotDeleting } = require('./_shared/account-guard'); await assertNotDeleting(db, openid); }
    catch (e) { return { ok:false, code:e.code, msg:'账号正在注销中，请稍后重试' }; }
    // audit4-D: rate-limit。1s/2 次（防 mock confirm 刷接口、防刷 vipOrders 表）
    const RL = require('./_shared/rate-limit');
    if (!await RL.allow(db, 'vipOrder:' + openid, 1000, 2)) {
      return { ok:false, code:'rate_limited', msg:'操作过于频繁' };
    }
  }

  // 拉/建用户档案
  const ensureUser = async () => {
    const ur = await db.collection('users').where({ _openid: openid }).limit(1).get();
    if (ur.data && ur.data.length) return ur.data[0];
    const newUser = {
      _openid: openid,
      vip: false,
      vipExpireAt: null,
      createdAt: db.serverDate(),
      updatedAt: db.serverDate()
    };
    const addR = await db.collection('users').add({ data: newUser });
    return { ...newUser, _id: addR._id };
  };

  // 查询当前 VIP 状态
  if (op === 'status') {
    const ur = await db.collection('users').where({ _openid: openid }).limit(1).get();
    const u = ur.data && ur.data[0];
    if (!u) return { ok: true, vip: false, expireAt: null };
    const now = new Date();
    const isVip = !!u.vip && u.vipExpireAt && new Date(u.vipExpireAt) > now;
    return { ok: true, vip: isVip, expireAt: u.vipExpireAt || null, plan: u.vipPlan || '' };
  }

  // 创建订单
  if (op === 'create') {
    const plan = PLAN_MAP[planId];
    if (!plan) return { ok: false, code: 'invalid_param', msg: '非法套餐' };
    // eslint-disable-next-line no-unused-vars
    const now = new Date();
    const expire = new Date();
    expire.setMonth(expire.getMonth() + plan.months);
    const r = await db.collection('vipOrders').add({
      data: {
        _openid: openid,
        planId,
        planName: plan.name,
        status: 'pending', // pending | paid | cancelled
        createdAt: db.serverDate(),
        expireAt: expire // 预计到期时间（支付后回写 users）
      }
    });
    return { ok: true, orderId: r._id };
  }

  // INTENTIONAL MOCK: 产品决策保留——上架时此 confirm 路径会一直白送 VIP（体验版）。
  // P0-1: 生产默认拒；需打开请设云函数环境变量 ALLOW_MOCK_CONFIRM=1。
  // 正式接入 wx.requestPayment 后，整个 mock 分支需替换为校验微信支付回调凭证。
  if (op === 'confirm') {
    if (process.env.ALLOW_MOCK_CONFIRM !== '1') {
      return { ok: false, code: 'mock_disabled', msg: '体验版自动开通已在本环境关闭' };
    }
    if (!orderId) return { ok: false, code: 'missing_param', msg: '缺 orderId' };
    const or = await db.collection('vipOrders').doc(orderId).get().catch(() => null);
    if (!or || !or.data) return { ok: false, code: 'not_found', msg: '订单不存在' };
    if (or.data._openid !== openid) return { ok: false, code: 'permission_denied', msg: '无权限' };

    // P0-C 幂等：已 paid 直接返回，防重复回调 / 重复点击触发二次发放
    if (or.data.status === 'paid') {
      return {
        ok: true,
        alreadyPaid: true,
        mockConfirm: true,
        expireAt: or.data.expireAt ? new Date(or.data.expireAt).toISOString().slice(0, 10) : null
      };
    }

    // 订单超过 30 分钟未支付不允许 confirm
    const createdAtMs = or.data.createdAt ? new Date(or.data.createdAt).getTime() : 0;
    if (createdAtMs && (Date.now() - createdAtMs) > 30 * 60 * 1000) {
      await db.collection('vipOrders').doc(orderId).update({
        data: { status: 'cancelled', cancelledAt: db.serverDate() }
      });
      return { ok: false, code: 'invalid_param', msg: '订单已超时' };
    }

    const plan = PLAN_MAP[or.data.planId];
    // 续费叠加：以现有未过期 vipExpireAt 为起点，否则从 now 起算
    const user = await ensureUser();
    const now = new Date();
    const baseExpire = (user.vipExpireAt && new Date(user.vipExpireAt) > now)
      ? new Date(user.vipExpireAt)
      : now;
    const expire = new Date(baseExpire);
    expire.setMonth(expire.getMonth() + plan.months);

    // P0-C 两阶段写补事务：先发权益（users.update），再标订单 paid（vipOrders.update）。
    // 若 users.update 失败 → 直接 throw VIP_GRANT_FAILED，订单仍 pending，下次 confirm 可重试。
    // 若 vipOrders.update 失败（权益已发） → 静默吞掉，下次 confirm 走幂等会重新标 paid。
    // 旧顺序「先标 paid 再发权益」一旦中间失败就出现「用户付钱、订单 paid、权益没发」黑洞，无法自愈。
    try {
      await db.collection('users').doc(user._id).update({
        data: {
          vip: true,
          vipExpireAt: expire,
          vipPlan: or.data.planId,
          vipSource: 'mock_trial',   // P0-1: 标记体验版，与真付费 paid 区开配额
          updatedAt: db.serverDate()
        }
      });
    } catch (e) {
      throw { code: 'VIP_GRANT_FAILED', msg: '权益发放失败，订单未标记已支付，稍后请重试 confirm' };
    }

    await db.collection('vipOrders').doc(orderId).update({
      data: { status: 'paid', paidAt: db.serverDate(), expireAt: expire }
    }).catch(() => { /* 权益已发，下次 confirm 走幂等修正 */ });

    return { ok: true, mockConfirm: true, expireAt: expire.toISOString().slice(0, 10) };
  }

  return { ok: false, code: 'invalid_param', msg: '未知 op' };
};
