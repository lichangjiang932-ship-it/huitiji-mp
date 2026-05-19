// quickstart: 返回当前用户 openid，供小程序初始化档案使用
const cloud = require('wx-server-sdk');
cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV });
const db = cloud.database();

exports.main = async () => {
  const ctx = cloud.getWXContext();
  const openid = ctx.OPENID || '';
  if (openid) {
    const r = await db.collection('users').where({ _openid: openid }).limit(1).get().catch(() => ({ data: [] }));
    if (!r.data || !r.data.length) {
      await db.collection('users').add({
        data: {
          _openid: openid,
          vip: false,
          vipExpireAt: null,
          createdAt: db.serverDate(),
          updatedAt: db.serverDate()
        }
      }).catch(() => null);
    }
  }
  return {
    openid,
    appid: ctx.APPID || '',
    unionid: ctx.UNIONID || ''
  };
};
