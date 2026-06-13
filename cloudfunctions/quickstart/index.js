// quickstart: 返回当前用户 openid + 访问态（VIP/试用），供小程序初始化档案使用
const cloud = require('wx-server-sdk');
cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV });
const db = cloud.database();
const { TRIAL_MS } = require('./_shared/vip-gate');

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
    const r = await db.collection('users').where({ _openid: openid }).limit(1).get().catch(() => ({ data: [] }));
    if (!r.data || !r.data.length) {
      // P0-A: 三视角 audit——重建 users doc 前先查 consent_tombstones。
      // ① 上次注销时 ageGroup='minor' → 必须恢复 minor 锁，避免
      //    「注销→重启 quickstart→空 doc→setProfile(adult)」绕过未成年人锁。
      // ② 上次注销留有 trialEndAt → 恢复，3 天试用按 openid 一次性（防注销重置）。
      let restoredAgeGroup = null;
      let restoredTrialEndAt = null;
      try {
        const tomb = await db.collection('consent_tombstones')
          .where({ _openid: openid }).limit(1).get();
        if (tomb.data && tomb.data[0]) {
          if (tomb.data[0].ageGroup === 'minor') restoredAgeGroup = 'minor';
          if (tomb.data[0].trialEndAt) restoredTrialEndAt = new Date(tomb.data[0].trialEndAt);
        }
      } catch (_) { /* 墓碑表不存在或读失败 → 不阻断冷启 */ }
      const base = {
        _openid: openid,
        vip: false,
        vipExpireAt: null,
        // 2026-06-12 商业模式：新用户自建档起 3 天免费试用全部功能
        trialEndAt: restoredTrialEndAt || new Date(Date.now() + TRIAL_MS),
        createdAt: db.serverDate(),
        updatedAt: db.serverDate()
      };
      if (restoredAgeGroup) base.ageGroup = restoredAgeGroup;
      await db.collection('users').add({ data: base }).catch(() => null);
      user = base;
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
