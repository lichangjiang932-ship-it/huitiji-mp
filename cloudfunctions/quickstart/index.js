// quickstart: 返回当前用户 openid，供小程序初始化档案使用
const cloud = require('wx-server-sdk');
cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV });
const db = cloud.database();

exports.main = async () => {
  const ctx = cloud.getWXContext();
  const openid = ctx.OPENID || '';
  let streak = null;
  if (openid) {
    const r = await db.collection('users').where({ _openid: openid }).limit(1).get().catch(() => ({ data: [] }));
    if (!r.data || !r.data.length) {
      // P0-A: 三视角 audit——重建 users doc 前先查 consent_tombstones。
      // 若上次注销时 ageGroup='minor'，本次重建必须把 minor 锁恢复，避免
      // 「注销→重启 quickstart→空 doc→setProfile(adult)」绕过未成年人锁。
      let restoredAgeGroup = null;
      try {
        const tomb = await db.collection('consent_tombstones')
          .where({ _openid: openid }).limit(1).get();
        if (tomb.data && tomb.data[0] && tomb.data[0].ageGroup === 'minor') {
          restoredAgeGroup = 'minor';
        }
      } catch (_) { /* 墓碑表不存在或读失败 → 不阻断冷启 */ }
      const base = {
        _openid: openid,
        vip: false,
        vipExpireAt: null,
        createdAt: db.serverDate(),
        updatedAt: db.serverDate()
      };
      if (restoredAgeGroup) base.ageGroup = restoredAgeGroup;
      await db.collection('users').add({ data: base }).catch(() => null);
    } else {
      // 2026-06-01: 顺带把云端 streak 子文档下发给前端做大并集合并，
      // 实现「换手机也能恢复连续打卡 / 成就」。新装设备本地空 → 直接采用云端。
      const u = r.data[0];
      if (u && u.streak && typeof u.streak === 'object') streak = u.streak;
    }
  }
  return {
    openid,
    appid: ctx.APPID || '',
    unionid: ctx.UNIONID || '',
    streak
  };
};
