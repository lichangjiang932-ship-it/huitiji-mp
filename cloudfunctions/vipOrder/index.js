// vipOrder: VIP 订单创建 / 支付 / 确认发货
//
// 两种模式（按 xpay.js getConfig().configured 自动分流）：
//   1. 真支付（微信小程序虚拟支付 wx.requestVirtualPayment，道具直购）：
//      create 返回 payParams（signData/paySig/signature）→ 前端拉起支付 →
//      confirm 用 /xpay/query_order 服务端查单验证已支付才发权益（前端 success 不可信）；
//      同时接收微信「xpay_goods_deliver_notify」消息推送（云开发控制台需把该事件绑定到本函数），
//      推送同样先查单验证再发货，应答 {ErrCode:0} 即视为发货成功。
//   2. 体验版（环境变量未配齐时）：confirm 走 mock 白送，受 ALLOW_MOCK_CONFIRM=1 闸门控制。
//
// 发权益三不变量（tests/vip-confirm-order-then-grant.test.js 锁定）：
//   ① 先 users.update(vip 字段) 再 vipOrders.update(status:paid)
//   ② 已 paid 订单幂等返回 alreadyPaid，不再写库
//   ③ users.update 失败 throw VIP_GRANT_FAILED，订单保持 pending 可重试
const cloud = require('wx-server-sdk');
cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV });
const db = cloud.database();
const XPay = require('./xpay.js');
const { ensureUser } = require('./_shared/ensure-user');
const RL = require('./_shared/rate-limit');

// 套餐 ID 用「时长描述」命名。在售三档：月度 / 季度 / 年度。
// productId 必须与虚拟支付后台「道具管理」已发布道具的 ID 一致（错误码 -15010）。
// eighteen/half 为历史别名（老 1年半 ¥168 订单），保留仅为老 vipOrders 记录仍可 confirm / 退款，
// 不进在售列表（ACTIVE_PLAN_IDS），也不可再新建 create。
const PLAN_MAP = {
  month:  { months: 1,  name: '月度会员', productId: 'vip_month' },
  season: { months: 3,  name: '季度会员', productId: 'vip_season' },
  year:   { months: 12, name: '年度会员', productId: 'vip_year' },
  // —— 历史别名（下线套餐，仅供老订单 confirm/退款）——
  eighteen: { months: 18, name: '1年半会员', productId: 'vip_eighteen' },
  half:     { months: 18, name: '1年半会员', productId: 'vip_eighteen' }
};
// 在售套餐（页面卡片从左到右顺序）：月度 → 季度 → 年度
const ACTIVE_PLAN_IDS = ['month', 'season', 'year'];

// 单次试卷分析（按次付费消耗品）：一次购买 = users.paperAnalysisCredits +1，与 VIP 套餐相互独立。
// productId 必须与虚拟支付后台「道具管理」已发布道具一致（错误码 -15010）。
// defaultPriceFen 仅用于展示/mock；真支付以环境变量 XPAY_PRICE_PAPER_ANALYSIS 为准（须与道具价格一致）。
const PAPER_ANALYSIS = { productId: 'paper_analysis_once', name: '单次试卷分析', defaultPriceFen: 2000 };

// 价格分 → '¥12.8' / '¥128' 展示串（单源在服务端，保证展示价 === 下单价）
function fmtYuan(fen) {
  if (!fen) return '';
  return '¥' + (fen / 100).toFixed(2).replace(/\.00$/, '').replace(/(\.\d)0$/, '$1');
}

function resolveAppid() {
  return process.env.WX_APPID || cloud.getWXContext().APPID || '';
}

// 拉/建用户档案。建档统一走 _shared/ensure-user（先查 consent_tombstones 恢复
// trialEndAt/minor，命中不发新试用），与 quickstart/setProfile/syncStreak 同一套墓碑口径（P1-A）。
async function ensureUserDoc(openid) {
  return ensureUser(db, openid, {});
}

// 发权益（mock 与真支付共用）。续费叠加：以现有未过期 vipExpireAt 为起点。
// codex-audit #1 幂等设计：到期目标先以**绝对值**写到订单 grantExpireAt（granting 标记），
// users 再按该绝对值写入——此后任何一步失败的重试都复用同一个绝对值，
// 杜绝「标 paid 失败 → 订单仍 pending → 重复 confirm 反复从新 vipExpireAt 续期」的双发。
// 写入顺序不变量（tests/vip-confirm-order-then-grant.test.js 锁定）：
//   ① granting 标记写失败 → 直接抛（尚未动 users，重试零副作用）
//   ② users.update 失败 → throw VIP_GRANT_FAILED，不标 paid
//   ③ status:'paid' 必须在 users.update 之后；写失败吞掉，重试走①复用同值幂等补标
async function grantVipForOrder(order, openid, source) {
  const user = await ensureUserDoc(openid);

  // ① 幂等锚点：订单上已有授予目标（上次发到一半）则复用，否则现算并先落到订单
  let expire = order.grantExpireAt ? new Date(order.grantExpireAt) : null;
  if (!expire || isNaN(expire.getTime())) {
    const plan = PLAN_MAP[order.planId];
    // 脏订单（planId 缺失/被删套餐/手工改库）过去会在 plan.months 上 TypeError → 500，
    // 且推送侧会当成「未发货」无限重推。显式拒并让调用方按业务错误处理。
    if (!plan || !Number.isFinite(plan.months)) {
      throw { code: 'invalid_plan', msg: '订单套餐无效（planId=' + String(order.planId || '') + '），请联系客服处理' };
    }
    const now = new Date();
    const baseExpire = (user.vipExpireAt && new Date(user.vipExpireAt) > now)
      ? new Date(user.vipExpireAt)
      : now;
    expire = new Date(baseExpire);
    expire.setMonth(expire.getMonth() + plan.months);
    await db.collection('vipOrders').doc(order._id).update({
      data: { grantExpireAt: expire, grantingAt: db.serverDate() }
    });
  }

  // ② 发权益：写绝对值（重试只会写同一个值，不会叠加续期）
  try {
    await db.collection('users').doc(user._id).update({
      data: {
        vip: true,
        vipExpireAt: expire,
        vipPlan: order.planId,
        vipSource: source,   // 'xpay' 真支付 / 'mock_trial' 体验版，区分配额口径
        updatedAt: db.serverDate()
      }
    });
  } catch (e) {
    throw { code: 'VIP_GRANT_FAILED', msg: '权益发放失败，订单未标记已支付，稍后请重试 confirm' };
  }

  // ③ 标订单 paid（失败吞掉：grantExpireAt 已在订单上，下次 confirm 复用同值幂等补标）
  await db.collection('vipOrders').doc(order._id).update({
    data: { status: 'paid', paidAt: db.serverDate(), expireAt: expire }
  }).catch(() => { /* 权益已发，重试无双发风险 */ });

  return expire;
}

// 单次试卷分析发货：原子幂等给 users.paperAnalysisCredits +1。
// 幂等锚点 = 订单 status：用事务保证「加次数 + 标 paid」要么都成、要么都不成，
// 杜绝「重复 confirm 双发次数」与「标 paid 失败导致付了没到账」。已 paid 直接幂等返回。
async function grantPaperCreditForOrder(order, openid) {
  const user = await ensureUserDoc(openid);
  const _ = db.command;
  let granted = false;
  await db.runTransaction(async (tx) => {
    const o = await tx.collection('vipOrders').doc(order._id).get();
    if (!o.data) throw { code: 'not_found', msg: '订单不存在' };
    if (o.data.status === 'paid') return; // 已发货 → 幂等，不重复加次数
    await tx.collection('users').doc(user._id).update({
      data: { paperAnalysisCredits: _.inc(1), updatedAt: db.serverDate() }
    });
    await tx.collection('vipOrders').doc(order._id).update({
      data: { status: 'paid', paidAt: db.serverDate(), creditGranted: true }
    });
    granted = true;
  });
  return granted;
}

// 创建「单次试卷分析」订单（mock / 真支付分流，与 VIP create 同结构）。
async function createPaperAnalysisOrder(event, openid, cfg) {
  const realPay = cfg.payInfraReady && cfg.prices.paperAnalysis > 0;

  // —— 体验版：仅建 pending 单，confirm 走 mock ——
  if (!realPay) {
    const r = await db.collection('vipOrders').add({
      data: {
        _openid: openid,
        orderType: 'paperAnalysis',
        productId: PAPER_ANALYSIS.productId,
        planName: PAPER_ANALYSIS.name,
        status: 'pending',
        createdAt: db.serverDate()
      }
    });
    return { ok: true, orderId: r._id, mock: true };
  }

  // —— 真支付：code 换 session_key → 建单 → 返回 wx.requestVirtualPayment 参数 ——
  if (!event.loginCode) {
    return { ok: false, code: 'login_failed', msg: '缺少 loginCode（支付前需 wx.login）' };
  }
  let sess;
  try {
    sess = await XPay.code2Session(resolveAppid(), cfg.appSecret, event.loginCode);
  } catch (e) {
    return { ok: false, code: 'login_failed', msg: (e && e.message) || 'code2Session 失败' };
  }
  if (sess.openid && sess.openid !== openid) {
    return { ok: false, code: 'login_failed', msg: '登录态不匹配，请重试' };
  }
  const priceFen = cfg.prices.paperAnalysis;
  const outTradeNo = XPay.buildOutTradeNo();
  const r = await db.collection('vipOrders').add({
    data: {
      _openid: openid,
      orderType: 'paperAnalysis',
      productId: PAPER_ANALYSIS.productId,
      planName: PAPER_ANALYSIS.name,
      status: 'pending',
      createdAt: db.serverDate(),
      outTradeNo,
      priceFen,
      env: cfg.env
    }
  });
  const payParams = XPay.buildClientPayParams(cfg, {
    productId: PAPER_ANALYSIS.productId,
    priceFen,
    outTradeNo,
    attach: outTradeNo,
    sessionKey: sess.sessionKey
  });
  return { ok: true, orderId: r._id, payParams, priceFen, priceText: fmtYuan(priceFen) };
}

// 管理端退款（op:'refund'，已过 XPAY_GOODS_ADMINS 白名单）。
// 入参 { orderId? | outTradeNo?, reason?, reqFrom? }。流程：定位订单 → query_order 拿可退金额
// → refund_order → 标订单 refunded → 回收该用户会员（退款即终止会员，单会员模型）。
async function handleRefund(event, cfg) {
  if (!cfg.configured) return { ok: false, code: 'xpay_not_configured', missing: cfg.missing };
  try {
    // 定位订单（orderId 优先，否则按 outTradeNo）
    let order = null;
    if (event.orderId) {
      const or = await db.collection('vipOrders').doc(String(event.orderId)).get().catch(() => null);
      order = or && or.data;
    } else if (event.outTradeNo) {
      const q = await db.collection('vipOrders').where({ outTradeNo: String(event.outTradeNo) }).limit(1).get();
      order = q.data && q.data[0];
    }
    if (!order) return { ok: false, code: 'not_found', msg: '订单不存在' };
    if (!order.outTradeNo) return { ok: false, code: 'invalid_param', msg: '该订单非真支付订单（无 outTradeNo），不可退款' };
    if (order.status === 'refunded') return { ok: true, alreadyRefunded: true };
    if (order.status !== 'paid') return { ok: false, code: 'invalid_param', msg: '仅已支付订单可退款，当前状态：' + order.status };

    const token = await XPay.getStableToken(resolveAppid(), cfg.appSecret);
    // 查单拿当前可退金额（left_fee），避免超额退/重复退
    const odr = await XPay.queryOrder(cfg, token, order._openid, order.outTradeNo);
    const leftFee = (odr.raw && Number(odr.raw.left_fee)) || 0;
    const refundFee = leftFee > 0 ? leftFee : (order.priceFen || 0);
    if (!refundFee) return { ok: false, code: 'invalid_param', msg: '无可退金额（可能已退完）' };

    const refundNo = XPay.buildRefundNo();
    await XPay.refundOrder(cfg, token, {
      openid: order._openid,
      outTradeNo: order.outTradeNo,
      refundFee,
      refundNo,
      reason: event.reason || '3',
      reqFrom: event.reqFrom || '1'
    });

    // 标订单 refunded（幂等锚点：退款单号 + 金额留痕）
    await db.collection('vipOrders').doc(order._id).update({
      data: { status: 'refunded', refundedAt: db.serverDate(), refundNo, refundFee }
    }).catch(() => {});

    // 回收会员：退款即终止（单会员模型；多笔叠加的极端场景由管理员二次核对）
    const ur = await db.collection('users').where({ _openid: order._openid }).limit(1).get();
    if (ur.data && ur.data[0]) {
      await db.collection('users').doc(ur.data[0]._id).update({
        data: { vip: false, vipExpireAt: null, vipRevokedAt: db.serverDate(), updatedAt: db.serverDate() }
      }).catch(() => {});
    }
    return { ok: true, refundNo, refundFee };
  } catch (e) {
    return { ok: false, code: 'refund_failed', msg: (e && e.message) || '退款失败' };
  }
}

// 微信「xpay_goods_deliver_notify」消息推送（用户支付成功 → 发货）。
// 入口按报文形状识别（MsgType:'event' 且无业务 op），且必经三道闸门：
//   ① 来源校验：推送由微信侧调用，调用方无用户态。带 OPENID 的请求只有配了
//      XPAY_NOTIFY_ALLOW_OPENIDS 白名单（联调自测用）才放行，普通用户伪造推送直接拒——
//      堵住「带着自己登录态、绕过 confirm 的限流/账号闸门去触发发货」这条路。
//   ② 限流：按 outTradeNo 维度限，防重放风暴打爆 query_order 配额。
//   ③ 归属比对：报文带 OpenId 时必须与订单 _openid 一致；**缺省时不跳过**，
//      改用订单自身 _openid 查单（查单本就按 openid+outTradeNo 核验，等价于服务端二次确认）。
// 纵深防御仍在：发货前必经 /xpay/query_order 查单，未支付不发权益；
// 已支付订单即使被代触发，权益也只发给订单 _openid 本人。
// 应答 {ErrCode:0} = 发货成功不再重推；{ErrCode:1} = 让微信稍后重推。
async function handleDeliverNotify(event, callerOpenid) {
  try {
    // ① 来源校验：微信推送不带用户 OPENID。带了就说明是小程序端伪造调用。
    if (callerOpenid) {
      const allow = String(process.env.XPAY_NOTIFY_ALLOW_OPENIDS || '')
        .split(',').map((x) => x.trim()).filter(Boolean);
      if (!allow.includes(callerOpenid)) {
        return { ErrCode: 0, ErrMsg: 'ignored: notify entry not callable by client' };
      }
    }

    const outTradeNo = String(event.OutTradeNo || '');
    if (!outTradeNo) return { ErrCode: 0, ErrMsg: 'ignored: no OutTradeNo' };

    // ② 限流：按订单号维度（推送无用户态）。60s/10 次足够覆盖微信正常重推节奏。
    // 发货是花钱动作，db 抖动时 fail-closed 让微信稍后重推，比放行重复发货安全。
    if (!await RL.allow(db, 'vipDeliver:' + outTradeNo, 60000, 10, { failClosed: true })) {
      return { ErrCode: 1, ErrMsg: 'rate limited, retry later' };
    }

    const q = await db.collection('vipOrders').where({ outTradeNo }).limit(1).get();
    const order = q.data && q.data[0];
    if (!order) return { ErrCode: 0, ErrMsg: 'ignored: order not found' };
    if (order.status === 'paid') return { ErrCode: 0, ErrMsg: 'ok' };
    // ③ 归属比对：带 OpenId 必须相符。缺省时不放宽——下面查单一律用 order._openid。
    if (event.OpenId && order._openid !== event.OpenId) {
      return { ErrCode: 0, ErrMsg: 'ignored: openid mismatch' };
    }

    const cfg = XPay.getConfig();
    if (!cfg.payInfraReady) return { ErrCode: 1, ErrMsg: 'xpay not configured yet' };

    // 不直接信推送内容，服务端查单验证已支付
    const token = await XPay.getStableToken(resolveAppid(), cfg.appSecret);
    const odr = await XPay.queryOrder(cfg, token, order._openid, outTradeNo);
    if (!odr.paid) return { ErrCode: 1, ErrMsg: 'order not paid yet, status=' + odr.status };

    if (order.orderType === 'paperAnalysis') {
      await grantPaperCreditForOrder(order, order._openid);
    } else {
      try {
        await grantVipForOrder(order, order._openid, 'xpay');
      } catch (e) {
        // 脏订单（套餐无效）重推多少次都不会成功，应答 0 停止重推并留待人工处理。
        if (e && e.code === 'invalid_plan') return { ErrCode: 0, ErrMsg: 'ignored: ' + e.code };
        throw e;
      }
    }
    // 应答 ErrCode:0 即完成发货确认；notify_provide_goods 仅作兜底，失败不影响应答
    try { await XPay.notifyProvideGoods(cfg, token, outTradeNo); } catch (e) { /* 推送应答已覆盖 */ }
    return { ErrCode: 0, ErrMsg: 'ok' };
  } catch (e) {
    return { ErrCode: 1, ErrMsg: 'retry: ' + ((e && (e.msg || e.message)) || 'internal') };
  }
}

exports.main = async (event) => {
  const { op, planId, orderId } = event;
  const openid = cloud.getWXContext().OPENID;

  // 消息推送分支（推送调用不带用户 OPENID，按报文形状识别）：必须在 openid 闸门之前。
  // 把调用方 openid 传下去做来源校验——客户端带着登录态打这个入口一律拒（见 handleDeliverNotify）。
  if (event && event.Event === 'xpay_goods_deliver_notify' && event.MsgType === 'event' && !op) {
    return handleDeliverNotify(event, openid);
  }

  if (!openid) return { ok: false, code: 'unauthenticated', msg: '未登录' };

  // P0-5: deleting 账号闸门（状态查询不拦，仅拦 create/confirm）
  if (op === 'create' || op === 'confirm') {
    const _agBlocked = await require('./_shared/account-guard').guardNotDeleting(db, openid);
    if (_agBlocked) return _agBlocked;
    // audit4-D: rate-limit。1s/2 次（防 confirm 刷接口、防刷 vipOrders 表）。
    // 支付是花钱动作 → fail-closed：db 抖动时拒绝，不放过重复 confirm。
    if (!await RL.allow(db, 'vipOrder:' + openid, 1000, 2, { failClosed: true })) {
      return { ok: false, code: 'rate_limited', msg: '操作过于频繁' };
    }
  }

  // —— 道具自检 / 自助发布（排障用）——
  // 背景：虚拟支付的道具库按环境(0现网/1沙箱)隔离，后台 UI 的「发布」不一定覆盖沙箱，
  // 报 -15010(道具未发布) 时用这两个 op 直查/直发微信道具库。
  // goodsCheck：查当前 XPAY_ENV 环境的上传/发布任务状态（只读）。
  // goodsSetup：把三档道具上传到当前环境并发布（内容固定为 PLAN_MAP+环境变量价格，幂等可重跑，无滥用面）。
  // 管理端运维 op（道具自检/发布 + 退款）：挂 XPAY_GOODS_ADMINS 白名单（逗号分隔 openid，
  // 未配置 = 全拒）。普通用户不得触发 start_upload_goods / start_publish_goods / refund_order。
  // 注意 create/confirm 不挂任何管理员门禁（P4 决策），只锁这些运维 op。
  if (op === 'goodsCheck' || op === 'goodsSetup' || op === 'refund') {
    const admins = String(process.env.XPAY_GOODS_ADMINS || '').split(',').map((s) => s.trim()).filter(Boolean);
    if (!admins.includes(openid)) {
      return { ok: false, code: 'permission_denied', msg: '仅管理员可操作（云函数环境变量 XPAY_GOODS_ADMINS 配置管理员 openid）' };
    }
    const cfg = XPay.getConfig();
    if (op === 'refund') return handleRefund(event, cfg);
    if (!cfg.configured) return { ok: false, code: 'xpay_not_configured', missing: cfg.missing };
    try {
      const token = await XPay.getStableToken(resolveAppid(), cfg.appSecret);
      const out = { ok: true, env: cfg.env };
      if (op === 'goodsSetup') {
        // 两段式 + 幂等：本次先发起上传、紧接着尝试发布（不内置等待，3 秒默认超时也能跑完）。
        // 上传是异步任务——若 publish 反馈「任务运行中/上传中」，隔 1 分钟再跑一次本 op 即可。
        const items = ACTIVE_PLAN_IDS.map((k) => ({
          id: PLAN_MAP[k].productId,
          name: '错题匠' + PLAN_MAP[k].name,
          price: cfg.prices[k],
          remark: PLAN_MAP[k].name
        }));
        // 单次试卷分析道具一并上传/发布（按次付费消耗品）
        items.push({
          id: PAPER_ANALYSIS.productId,
          name: '错题匠' + PAPER_ANALYSIS.name,
          price: cfg.prices.paperAnalysis || PAPER_ANALYSIS.defaultPriceFen,
          remark: PAPER_ANALYSIS.name
        });
        out.upload = await XPay.callXpay('/xpay/start_upload_goods',
          { env: cfg.env, upload_item: items }, cfg.appKey, token)
          .catch((e) => ({ error: (e && e.message) || String(e) }));
        out.publish = await XPay.callXpay('/xpay/start_publish_goods',
          { env: cfg.env, publish_item: items.map((it) => ({ id: it.id })) }, cfg.appKey, token)
          .catch((e) => ({ error: (e && e.message) || String(e) }));
        return out;
      }
      // goodsCheck：查上传/发布任务状态（status: 0 无任务 1 运行中 2 部分失败 3 成功；
      // item 内 upload_status/publish_status: 2=成功）
      out.uploadTask = await XPay.callXpay('/xpay/query_upload_goods', { env: cfg.env }, cfg.appKey, token)
        .catch((e) => ({ error: (e && e.message) || String(e) }));
      out.publishTask = await XPay.callXpay('/xpay/query_publish_goods', { env: cfg.env }, cfg.appKey, token)
        .catch((e) => ({ error: (e && e.message) || String(e) }));
      return out;
    } catch (e) {
      return { ok: false, code: 'pay_verify_failed', msg: (e && e.message) || 'goods check failed' };
    }
  }

  // 套餐与支付配置（前端据 configured 分流真支付 / 体验版 UI；价格单源在服务端）
  if (op === 'plans') {
    const cfg = XPay.getConfig();
    // 仅回在售三档（ACTIVE_PLAN_IDS）；eighteen/half 为历史别名，不进列表避免冒出多余卡片
    const plans = ACTIVE_PLAN_IDS.map((k) => ({
      id: k,
      name: PLAN_MAP[k].name,
      months: PLAN_MAP[k].months,
      priceFen: cfg.configured ? cfg.prices[k] : 0,
      priceText: cfg.configured ? fmtYuan(cfg.prices[k]) : ''
    }));
    // missing：未配齐时返回缺的环境变量名（仅变量名无值），前端 Log + 云端测试都能直接看到原因
    return { ok: true, configured: cfg.configured, env: cfg.env, plans, missing: cfg.missing };
  }

  // 查询当前 VIP / 试用状态（口径与 _shared/vip-gate 一致）
  if (op === 'status') {
    const ur = await db.collection('users').where({ _openid: openid }).limit(1).get();
    const u = ur.data && ur.data[0];
    const now = Date.now();
    if (!u) {
      // 档案尚未建（quickstart 即将补建）→ 按试用中放行口径
      return { ok: true, vip: false, expireAt: null, trialActive: true, trialEndAt: null, allowed: true };
    }
    const isVip = !!(u.vip && u.vipExpireAt && new Date(u.vipExpireAt).getTime() > now);
    let trialEndTs = u.trialEndAt ? new Date(u.trialEndAt).getTime() : 0;
    if (!trialEndTs && u.createdAt) trialEndTs = new Date(u.createdAt).getTime() + 3 * 24 * 60 * 60 * 1000;
    const trialActive = trialEndTs ? now < trialEndTs : false;
    return {
      ok: true,
      vip: isVip,
      expireAt: u.vipExpireAt || null,
      plan: u.vipPlan || '',
      trialActive,
      trialEndAt: trialEndTs || null,
      allowed: isVip || trialActive
    };
  }

  // 单次试卷分析：价格 + 是否真支付 + 当前剩余次数（前端据此显示「购买 ¥20 / 我有 N 次」）
  if (op === 'paperAnalysisInfo') {
    const cfg = XPay.getConfig();
    const realPay = cfg.payInfraReady && cfg.prices.paperAnalysis > 0;
    const priceFen = cfg.prices.paperAnalysis || PAPER_ANALYSIS.defaultPriceFen;
    const ur = await db.collection('users').where({ _openid: openid }).limit(1).get();
    const u = ur.data && ur.data[0];
    return {
      ok: true,
      configured: realPay,
      name: PAPER_ANALYSIS.name,
      priceFen,
      priceText: fmtYuan(priceFen),
      credits: (u && u.paperAnalysisCredits) || 0
    };
  }

  // 创建订单
  if (op === 'create') {
    // 单次试卷分析（按次付费）：独立于 VIP 套餐，先分流
    if (event.productKind === 'paperAnalysis') {
      return createPaperAnalysisOrder(event, openid, XPay.getConfig());
    }
    const plan = PLAN_MAP[planId];
    if (!plan) return { ok: false, code: 'invalid_param', msg: '非法套餐' };
    // 历史别名（eighteen/half）已下线：只保留给老订单 confirm/退款，不可再新建
    if (ACTIVE_PLAN_IDS.indexOf(planId) < 0) {
      return { ok: false, code: 'invalid_param', msg: '该套餐已下线' };
    }
    const cfg = XPay.getConfig();

    // —— 体验版：仅建 pending 单，confirm 走 mock ——
    if (!cfg.configured) {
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

    // —— 真支付：code 换 session_key → 建单 → 返回 wx.requestVirtualPayment 参数 ——
    if (!event.loginCode) {
      return { ok: false, code: 'login_failed', msg: '缺少 loginCode（支付前需 wx.login）' };
    }
    let sess;
    try {
      sess = await XPay.code2Session(resolveAppid(), cfg.appSecret, event.loginCode);
    } catch (e) {
      return { ok: false, code: 'login_failed', msg: (e && e.message) || 'code2Session 失败' };
    }
    // code 必须属于调用者本人（防拿他人 code 代下单）
    if (sess.openid && sess.openid !== openid) {
      return { ok: false, code: 'login_failed', msg: '登录态不匹配，请重试' };
    }

    const priceFen = cfg.prices[planId];
    const outTradeNo = XPay.buildOutTradeNo();
    const r = await db.collection('vipOrders').add({
      data: {
        _openid: openid,
        planId,
        planName: plan.name,
        status: 'pending',
        createdAt: db.serverDate(),
        outTradeNo,
        priceFen,
        productId: plan.productId,
        env: cfg.env
      }
    });
    const payParams = XPay.buildClientPayParams(cfg, {
      productId: plan.productId,
      priceFen,
      outTradeNo,
      attach: outTradeNo,
      sessionKey: sess.sessionKey
    });
    return { ok: true, orderId: r._id, payParams, priceFen, priceText: fmtYuan(priceFen) };
  }

  if (op === 'confirm') {
    if (!orderId) return { ok: false, code: 'missing_param', msg: '缺 orderId' };
    const or = await db.collection('vipOrders').doc(orderId).get().catch(() => null);
    if (!or || !or.data) return { ok: false, code: 'not_found', msg: '订单不存在' };
    if (or.data._openid !== openid) return { ok: false, code: 'permission_denied', msg: '无权限' };

    // P0-C 幂等：已 paid 直接返回，防重复回调 / 重复点击触发二次发放
    if (or.data.status === 'paid') {
      if (or.data.orderType === 'paperAnalysis') {
        return { ok: true, alreadyPaid: true, productKind: 'paperAnalysis' };
      }
      return {
        ok: true,
        alreadyPaid: true,
        expireAt: or.data.expireAt ? new Date(or.data.expireAt).toISOString().slice(0, 10) : null
      };
    }

    const cfg = XPay.getConfig();

    // —— 真支付：服务端查单验证（前端 success 回调不可信），已支付才发权益 ——
    // 用 payInfraReady（offerId+appKey+appSecret）而非 configured：单次试卷分析订单不依赖
    // VIP 三档价配齐，只要订单有 outTradeNo（建单时即真支付）就按真支付查单核验。
    if (cfg.payInfraReady && or.data.outTradeNo) {
      let odr;
      try {
        const token = await XPay.getStableToken(resolveAppid(), cfg.appSecret);
        odr = await XPay.queryOrder(cfg, token, openid, or.data.outTradeNo);
        if (!odr.paid) {
          return { ok: false, code: 'not_paid', msg: '尚未查到支付成功，稍后自动到账', status: odr.status };
        }
        if (or.data.orderType === 'paperAnalysis') {
          await grantPaperCreditForOrder(or.data, openid);
          try { await XPay.notifyProvideGoods(cfg, token, or.data.outTradeNo); } catch (e) { /* 推送/重查兜底 */ }
          return { ok: true, productKind: 'paperAnalysis', granted: true };
        }
        const expire = await grantVipForOrder(or.data, openid, 'xpay');
        try { await XPay.notifyProvideGoods(cfg, token, or.data.outTradeNo); } catch (e) { /* 推送/重查兜底 */ }
        return { ok: true, expireAt: expire.toISOString().slice(0, 10) };
      } catch (e) {
        if (e && e.code === 'VIP_GRANT_FAILED') throw e;
        return { ok: false, code: 'pay_verify_failed', msg: (e && e.message) || '支付校验失败' };
      }
    }

    // —— 体验版 INTENTIONAL MOCK：白送通道，生产默认拒。 ——
    // P0-1: 需打开请设云函数环境变量 ALLOW_MOCK_CONFIRM=1。
    if (process.env.ALLOW_MOCK_CONFIRM !== '1') {
      return { ok: false, code: 'mock_disabled', msg: '体验版自动开通已在本环境关闭' };
    }

    // 订单超过 30 分钟未支付不允许 confirm（仅体验版路径；真支付以查单为准）
    const createdAtMs = or.data.createdAt ? new Date(or.data.createdAt).getTime() : 0;
    if (createdAtMs && (Date.now() - createdAtMs) > 30 * 60 * 1000) {
      await db.collection('vipOrders').doc(orderId).update({
        data: { status: 'cancelled', cancelledAt: db.serverDate() }
      });
      return { ok: false, code: 'invalid_param', msg: '订单已超时' };
    }

    if (or.data.orderType === 'paperAnalysis') {
      await grantPaperCreditForOrder(or.data, openid);
      return { ok: true, mockConfirm: true, productKind: 'paperAnalysis', granted: true };
    }
    const expire = await grantVipForOrder(or.data, openid, 'mock_trial');
    return { ok: true, mockConfirm: true, expireAt: expire.toISOString().slice(0, 10) };
  }

  return { ok: false, code: 'invalid_param', msg: '未知 op' };
};
