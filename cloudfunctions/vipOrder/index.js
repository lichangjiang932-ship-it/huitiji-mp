// vipOrder: VIP 订单创建与确认（后端 mock，至少保证状态无法被前端直接篡改）
const cloud = require('wx-server-sdk');
cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV });
const db = cloud.database();

// P4: 防黑产 mock 支付白嫖 VIP
// 上架前未接 wx.requestPayment，仅允许测试账号（ADMIN_OPENIDS）走 confirm
// 生产接入后改为校验微信支付回调凭证。
const ADMIN_OPENIDS = (process.env.ADMIN_OPENIDS || '')
  .split(',').map(s => s.trim()).filter(Boolean);
const PAYMENT_LIVE = String(process.env.PAYMENT_LIVE || '') === '1';

const PLAN_MAP = {
  half:   { months: 18, name: '1年半会员' },
  year:   { months: 12, name: '1年会员' },
  season: { months: 3,  name: '季度会员' }
};

exports.main = async (event) => {
  const { op, planId, orderId } = event;
  const openid = cloud.getWXContext().OPENID;
  if (!openid) return { ok: false, msg: '未登录' };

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
    if (!plan) return { ok: false, msg: '非法套餐' };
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

  // 确认支付（mock：前端模拟支付完成后调此接口）
  if (op === 'confirm') {
    if (!orderId) return { ok: false, msg: '缺 orderId' };
    // P4: 未接入真微信支付前，只允许测试账号走 mock confirm
    if (!PAYMENT_LIVE && !ADMIN_OPENIDS.includes(openid)) {
      return { ok: false, msg: '支付能力未开通，请稍后重试' };
    }
    const or = await db.collection('vipOrders').doc(orderId).get().catch(() => null);
    if (!or || !or.data) return { ok: false, msg: '订单不存在' };
    if (or.data._openid !== openid) return { ok: false, msg: '无权限' };
    if (or.data.status === 'paid') return { ok: false, msg: '订单已支付' };

    // 订单超过 30 分钟未支付不允许 confirm
    const createdAtMs = or.data.createdAt ? new Date(or.data.createdAt).getTime() : 0;
    if (createdAtMs && (Date.now() - createdAtMs) > 30 * 60 * 1000) {
      await db.collection('vipOrders').doc(orderId).update({
        data: { status: 'cancelled', cancelledAt: db.serverDate() }
      });
      return { ok: false, msg: '订单已超时' };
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

    await db.collection('vipOrders').doc(orderId).update({
      data: { status: 'paid', paidAt: db.serverDate(), expireAt: expire }
    });

    await db.collection('users').doc(user._id).update({
      data: {
        vip: true,
        vipExpireAt: expire,
        vipPlan: or.data.planId,
        updatedAt: db.serverDate()
      }
    });

    return { ok: true, expireAt: expire.toISOString().slice(0, 10) };
  }

  return { ok: false, msg: '未知 op' };
};
