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
        this.setData({ list: r.list })
        // 找到自己的排名
        const app = getApp()
        const myOpenid = app.globalData.openid
        const me = r.list.find(item => item.openid === myOpenid)
        if (me) this.setData({ myRank: me.rank })
      }
    } catch (e) {
      wx.showToast({ title: '加载失败', icon: 'none' })
    }
    this.setData({ loading: false })
  },

  back() { wx.navigateBack() },
})
