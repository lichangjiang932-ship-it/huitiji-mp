// 写一道错题：校验字段 + 写库（数据库默认仅本人可读写）
const cloud = require('wx-server-sdk');
cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV });
const db = cloud.database();

exports.main = async (event) => {
  const { bookId, subject, grade, imageFileID, title, source } = event;
  if (!subject) return { ok: false, msg: '缺学科' };
  if (!imageFileID && !title) return { ok: false, msg: '至少要有图或标题' };

  const r = await db.collection('wrongs').add({
    data: {
      bookId: bookId || 'all',
      subject,
      grade: grade || '一年级上',
      imageFileID: imageFileID || '',
      title: title || '',
      source: source || '拍照',
      practiced: 0,
      createdAt: db.serverDate()
    }
  });
  return { ok: true, id: r._id };
};
