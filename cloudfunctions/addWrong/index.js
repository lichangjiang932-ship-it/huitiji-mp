// addWrong: 新增一道错题
const cloud = require('wx-server-sdk');
cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV });
const db = cloud.database();

exports.main = async (event) => {
  const openid = cloud.getWXContext().OPENID;
  const {
    bookId = '',
    subject = '',
    grade = '',
    imageFileID = '',
    title = '',
    source = '框选',
    rect = null
  } = event || {};

  if (!imageFileID) return { ok: false, msg: '缺 imageFileID' };

  const r = await db.collection('wrongs').add({
    data: {
      _openid: openid,
      bookId: bookId === 'all' ? '' : bookId,
      subject,
      grade,
      imageFileID,
      title,
      source,
      rect,
      practiced: 0,
      createdAt: db.serverDate(),
      updatedAt: db.serverDate()
    }
  });

  return { ok: true, id: r._id };
};
