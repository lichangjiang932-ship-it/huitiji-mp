// composeAndSave: 组卷保存为 papers 记录
const cloud = require('wx-server-sdk');
cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV });
const db = cloud.database();
const _ = db.command;

exports.main = async (event) => {
  const { wrongIds = [], settings = {}, title } = event;
  const openid = cloud.getWXContext().OPENID;
  if (!wrongIds.length) return { ok: false, msg: '缺 wrongIds' };

  // 校验都是自己的错题
  const check = await db.collection('wrongs')
    .where({ _id: _.in(wrongIds), _openid: openid })
    .count();
  if (check.total !== wrongIds.length) {
    return { ok: false, msg: '部分错题不存在或无权限' };
  }

  const r = await db.collection('papers').add({
    data: {
      title: title || `组卷 ${new Date().toLocaleDateString()}`,
      wrongIds,
      count: wrongIds.length,
      settings: {
        cols: settings.cols || 2,
        size: settings.size || 'A4',
        withAnswer: !!settings.withAnswer
      },
      exportUrl: '',
      createdAt: db.serverDate()
    }
  });

  return { ok: true, paperId: r._id, count: wrongIds.length };
};
