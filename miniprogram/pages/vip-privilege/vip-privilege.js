const C = require('../../utils/cloud.js');

Page({
  data: {
    user: {},
    expireAt: '2026-12-31',
    privileges: [
      { icon: 'infinity',    name: '无限错题', desc: '不限拍照与上传数量', on: true },
      { icon: 'printer',     name: '高清打印', desc: '导出 A4 高清 PDF',   on: true },
      { icon: 'paper-stack', name: '智能组卷', desc: '一键组成练习卷',     on: true },
      { icon: 'cloud',       name: '云端同步', desc: '多设备实时同步',     on: true },
      { icon: 'edit',        name: '试卷擦除', desc: '去手迹保留原题',     on: true },
      { icon: 'chart',       name: '深度分析', desc: '掌握情况图表化',     on: true },
      { icon: 'mascot',      name: 'AI 小布',  desc: '答疑助手优先响应',   on: true },
      { icon: 'gift',        name: '专属客服', desc: '问题 1V1 解答',      on: true }
    ]
  },
  async onLoad() {
    let u = wx.getStorageSync('user') || {};
    try {
      await C.ready();
      const r = await C.call('vipOrder', { op: 'status' });
      if (r && r.ok) {
        u.vip = r.vip;
        if (r.expireAt) u.vipExpireAt = r.expireAt;
        wx.setStorageSync('user', u);
      }
    } catch (e) { /* 离线兼容 */ }
    if (u.vipExpireAt) this.setData({ expireAt: u.vipExpireAt });
    this.setData({ user: u });
  },
  back() { wx.navigateBack(); },
  renew() { wx.navigateTo({ url: '/pages/vip/vip' }); },
  share() { wx.showShareMenu(); wx.showToast({ title: '右上角分享', icon: 'none' }); }
});
