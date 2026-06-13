// common/lib/vip-gate.js · 全功能 VIP 门禁（含新用户 3 天免费试用）
//
// 商业模式（2026-06-12 起）：全部功能性操作需要 VIP；新注册用户自注册起 3 天内
// 免费试用全部功能（users.trialEndAt，quickstart 建档时写入，注销落墓碑防重置）。
//
// 判定：allowed = VIP 未过期 || now < trialEndAt
// 急停开关：云函数环境变量 VIP_GATE_DISABLED=1 → 全放行（线上事故时一键关门禁）。
//
// 永远免费（不接本模块）：查看自有数据(listMine/quickstart)、删除(delWrong/delPaper/
// bookOps del)、消息已读(markRead)、打卡同步(syncStreak)、资料(setProfile)、
// 注销(deleteAccount)、购买(vipOrder)。

const TRIAL_DAYS = 3;
const TRIAL_MS = TRIAL_DAYS * 24 * 60 * 60 * 1000;

// 读取用户访问态。三种情形分开处理（codex-audit #4）：
//   - 查询成功且 doc 缺失（极冷启竞态）→ 按试用中放行：quickstart 马上补建档，不误杀新用户
//   - 查询成功但档案缺 trialEndAt/createdAt（异常档案）→ 按试用过期（与 vipOrder.status 同口径）
//   - 查询本身失败（DB 抖动）→ unknown:true，由 requireVipOrTrial fail-closed 返回可重试错误
async function getAccess(db, openid) {
  let u = null;
  let readFailed = false;
  try {
    const r = await db.collection('users').where({ _openid: openid }).limit(1).get();
    u = r.data && r.data[0];
  } catch (e) { readFailed = true; }

  if (readFailed) {
    return { vip: false, trialActive: false, trialEndAt: null, allowed: false, unknown: true };
  }

  const now = Date.now();
  const vipActive = !!(u && u.vip && u.vipExpireAt && new Date(u.vipExpireAt).getTime() > now);
  // trialEndAt 缺失（老档案未回填）按 createdAt+3 天估算
  let trialEndAt = u && u.trialEndAt ? new Date(u.trialEndAt).getTime() : 0;
  if (!trialEndAt && u && u.createdAt) trialEndAt = new Date(u.createdAt).getTime() + TRIAL_MS;
  // doc 不存在 → 放行；存在但两个时间字段都没有 → 视为过期（不给永久试用后门）
  const trialActive = !u ? true : (trialEndAt ? now < trialEndAt : false);

  return {
    vip: vipActive,
    trialActive,
    trialEndAt: trialEndAt || null,
    allowed: vipActive || trialActive
  };
}

// 云函数入口统一闸门。放行返回 null；拦截返回标准错误对象（直接 return 给前端）。
// 用法：const gate = await requireVipOrTrial(db, openid); if (gate) return gate;
async function requireVipOrTrial(db, openid) {
  if (process.env.VIP_GATE_DISABLED === '1') return null;
  const acc = await getAccess(db, openid);
  if (acc.allowed) return null;
  if (acc.unknown) {
    // DB 读取失败：fail-closed 但给可重试语义，避免被当成「要充值」误导
    return { ok: false, code: 'access_check_failed', msg: '服务繁忙，请稍后重试' };
  }
  return {
    ok: false,
    code: 'vip_required',
    trialExpired: true,
    trialEndAt: acc.trialEndAt,
    msg: '免费试用已结束，开通会员后继续使用'
  };
}

module.exports = { TRIAL_DAYS, TRIAL_MS, getAccess, requireVipOrTrial };
