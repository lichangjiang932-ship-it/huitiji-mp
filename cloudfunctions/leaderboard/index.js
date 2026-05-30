// 排行榜云函数 — 匿名练习排名
// 隐私：绝不把他人 openid 返回给前端，仅在云端比对标记「本人」。
const cloud = require('wx-server-sdk')
cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV })
const db = cloud.database()

exports.main = async () => {
  const openid = cloud.getWXContext().OPENID
  if (!openid) return { ok: false, code: 'unauthenticated', msg: '未登录' }
  try {
    // 聚合：按 _openid 分组统计练习次数（云函数有管理员权限，可跨用户聚合）
    const r = await db.collection('wrongs').aggregate()
      .group({
        _id: '$_openid',
        totalPractice: { $sum: '$practiced' },
        totalWrongs: { $sum: 1 },
      })
      .sort({ totalPractice: -1 })
      .limit(50)
      .end()

    let myRank = null
    // 脱敏映射：不外泄任何用户的 openid，只返回名次/练习量 + 本人标记
    const list = (r.list || []).map((item, i) => {
      const isMe = item._id === openid
      if (isMe) myRank = i + 1
      return {
        rank: i + 1,
        isMe,
        practice: item.totalPractice || 0,
        wrongs: item.totalWrongs || 0,
      }
    })
    return { ok: true, list, myRank }
  } catch (e) {
    // 不回吐 e.message，避免泄露内部结构
    return { ok: false, code: 'internal', msg: '加载失败' }
  }
}
