// quickstart: 返回当前用户 openid，供小程序初始化档案使用
const cloud = require('wx-server-sdk');
cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV });

exports.main = async () => {
  const ctx = cloud.getWXContext();
  return {
    openid: ctx.OPENID || '',
    appid: ctx.APPID || '',
    unionid: ctx.UNIONID || ''
  };
};
