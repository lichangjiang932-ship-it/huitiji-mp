// eslint-disable-next-line no-unused-vars
const C = require('../../utils/cloud.js');
const VipCache = require('../../utils/vip-cache.js');
const R = require('../../utils/routes.js');

Page({
  data: {
    user: {},
    expireAt: '2026-12-31',
    privileges: [
      { icon: 'infinity',    name: '无限错题', desc: '不限拍照与上传数量', on: true },
      { icon: 'printer',     name: '高清打印', desc: '导出 A4 高清 PDF',   on: true },
      { icon: 'paper-stack', name: '智能组卷', desc: '一键组成练习卷',     on: true },
      { icon: 'cloud',       name: '云端同步', desc: '多设备实时同步',     on: true },
      { icon: 'edit',        name: '快速记录', desc: '拍照即存，稍后再整理',           on: true },
      { icon: 'chart',       name: '深度分析', desc: '掌握情况图表化',     on: true },
      { icon: 'mascot',      name: 'AI 讲题',  desc: '体验版优先体验',   on: true },
      { icon: 'gift',        name: '错题备份', desc: '多设备云端同步',      on: true }
    ]
  },
  onLoad() {
    // F4/F5: VipCache 带缓存，离线/慢网立即出 UI
    const u = VipCache.getVipQuick((freshUser) => {
      this.setData({
        user: freshUser,
        expireAt: freshUser.vipExpireAt || this.data.expireAt
      });
    });
    if (u.vipExpireAt) this.setData({ expireAt: u.vipExpireAt });
    this.setData({ user: u });
  },
  back() { wx.navigateBack(); },
  renew() { wx.navigateTo({ url: R.vip() }); },
  share() { wx.showShareMenu(); wx.showToast({ title: '右上角分享', icon: 'none' }); }
});
