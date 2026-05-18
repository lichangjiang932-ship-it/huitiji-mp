// 聚合统计 + 最近列表，给文档页和首页用
const cloud = require('wx-server-sdk');
cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV });
const db = cloud.database();

exports.main = async () => {
  const [wrongs, papers, books] = await Promise.all([
    db.collection('wrongs').count().catch(() => ({ total: 0 })),
    db.collection('papers').count().catch(() => ({ total: 0 })),
    db.collection('books').count().catch(() => ({ total: 0 }))
  ]);
  return {
    stats: {
      wrong: wrongs.total || 0,
      paper: papers.total || 0,
      book: books.total || 0,
      accuracy: 0
    }
  };
};
