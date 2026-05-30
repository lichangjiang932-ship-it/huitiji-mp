const C = require('../../utils/cloud.js')
const Streak = require('../../utils/streak.js')

Page({
  data: {
    list: [],
    myRank: null,
    loading: true,
    level: null,
  },

  async onLoad() {
    this.setData({ level: Streak.getLevel() })
    await this.loadRankings()
  },

  async loadRankings() {
    this.setData({ loading: true })
    try {
      await C.ready()
      const r = await C.call('leaderboard')
      if (r && r.ok && Array.isArray(r.list)) {
        // 云端已脱敏，前端再过一次白名单：避免后端如有新增字段（openid/手机号等）误外泄
        const safeList = r.list.map(it => ({
          rank: it.rank,
          nickname: it.nickname,
          score: it.score,
          isMe: it.isMe,
          avatar: it.avatar,
        }));
        this.setData({ list: safeList, myRank: r.myRank || null })
      }
    } catch (e) {
      wx.showToast({ title: '加载失败', icon: 'none' })
    }
    this.setData({ loading: false })
  },

  back() { wx.navigateBack() },
})
