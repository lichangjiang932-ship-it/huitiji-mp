// 排行榜云函数 — 查询所有用户的练习排名
const cloud = require('wx-server-sdk')
cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV })
const db = cloud.database()

exports.main = async () => {
  try {
    // 聚合：按 _openid 分组统计练习次数
    const r = await db.collection('wrongs').aggregate()
      .group({
        _id: '$_openid',
        totalPractice: { $sum: '$practiced' },
        totalWrongs: { $sum: 1 },
      })
      .sort({ totalPractice: -1 })
      .limit(50)
      .end()

    const list = (r.list || []).map((item, i) => ({
      rank: i + 1,
      openid: item._id,
      practice: item.totalPractice || 0,
      wrongs: item.totalWrongs || 0,
    }))

    return { ok: true, list }
  } catch (e) {
    return { ok: false, error: e.message }
  }
}
