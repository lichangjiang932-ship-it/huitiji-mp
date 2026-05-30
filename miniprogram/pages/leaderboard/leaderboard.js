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
        // 云端已脱敏：直接用 isMe / myRank，不再依赖外泄的 openid
        this.setData({ list: r.list, myRank: r.myRank || null })
      }
    } catch (e) {
      wx.showToast({ title: '加载失败', icon: 'none' })
    }
    this.setData({ loading: false })
  },

  back() { wx.navigateBack() },
})
