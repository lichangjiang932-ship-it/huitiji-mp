// quickstart: 返回当前用户 openid + 访问态（VIP/试用），供小程序初始化档案使用
const cloud = require('wx-server-sdk');
cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV });
const db = cloud.database();
const { TRIAL_MS } = require('./_shared/vip-gate');
const { ensureUser } = require('./_shared/ensure-user');

exports.main = async () => {
  const ctx = cloud.getWXContext();
  const openid = ctx.OPENID || '';
  let streak = null;
  let user = null;
  if (openid) {
    // M10: 注销进行中（users.deleting=true 且未过 TTL）禁止重建/下发 users doc，
    // 避免「注销中冷启 quickstart → 重建空 doc」复活刚注销的账号。
    // 若 doc 已被物理删除（注销完成）则放行，按新用户冷启处理。
    try {
      const { assertNotDeleting } = require('./_shared/account-guard');
      await assertNotDeleting(db, openid);
    } catch (e) {
      return { openid, appid: ctx.APPID || '', unionid: ctx.UNIONID || '', streak: null, deleting: true };
    }
    // rate-limit：quickstart 做用户查询/建档，10s/5 防 API 滥用刷试用
    const RL = require('./_shared/rate-limit');
    if (!await RL.allow(db, 'quickstart:' + openid, 10000, 5)) {
      return { ok: false, code: 'rate_limited', msg: '操作过于频繁', openid, access: { allowed: false } };
    }
    const r = await db.collection('users').where({ _openid: openid }).limit(1).get().catch(() => ({ data: [] }));
    if (!r.data || !r.data.length) {
      // 建档统一走 _shared/ensure-user：doc 不存在时先查 consent_tombstones 恢复
      // trialEndAt/minor（命中不发新试用），未命中才发首次 3 天试用。墓碑恢复逻辑单源于此，
      // 不在 quickstart 内另写一套，避免与 setProfile/syncStreak 行为分叉（P1-A）。
      user = await ensureUser(db, openid, {}).catch(() => null);
      if (!user) {
        // DB 抖动导致建档失败：给前端一个内存试用态兜底（与历史 fail-open 一致），
        // 真正的功能门禁仍在各云函数服务端 vip-gate 二次校验，不靠这里防白嫖。
        user = { vip: false, vipExpireAt: null, trialEndAt: new Date(Date.now() + TRIAL_MS) };
      }
    } else {
      const u = r.data[0];
      user = u;
      // 2026-06-01: 顺带把云端 streak 子文档下发给前端做大并集合并，
      // 实现「换手机也能恢复连续打卡 / 成就」。新装设备本地空 → 直接采用云端。
      if (u && u.streak && typeof u.streak === 'object') streak = u.streak;
      // 老档案回填 trialEndAt（按 createdAt+3 天；与 vip-gate 估算口径一致）
      if (!u.trialEndAt) {
        const baseTs = u.createdAt ? new Date(u.createdAt).getTime() : Date.now();
        const backfill = new Date(baseTs + TRIAL_MS);
        user.trialEndAt = backfill;
        await db.collection('users').doc(u._id)
          .update({ data: { trialEndAt: backfill, updatedAt: db.serverDate() } })
          .catch(() => null);
      }
    }
  }

  // 访问态（与 _shared/vip-gate 同口径）：前端据此显示试用倒计时 / 过期引导
  const now = Date.now();
  const vipActive = !!(user && user.vip && user.vipExpireAt && new Date(user.vipExpireAt).getTime() > now);
  const trialEndTs = user && user.trialEndAt ? new Date(user.trialEndAt).getTime() : 0;
  const trialActive = trialEndTs ? now < trialEndTs : false;

  return {
    openid,
    appid: ctx.APPID || '',
    unionid: ctx.UNIONID || '',
    streak,
    access: {
      vip: vipActive,
      vipExpireAt: (user && user.vipExpireAt) || null,
      trialActive,
      trialEndAt: trialEndTs || null,
      allowed: vipActive || trialActive
    }
  };
};
