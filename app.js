App({
  onLaunch() {
    // 本地 mock 数据初始化
    if (!wx.getStorageSync('user')) {
      wx.setStorageSync('user', {
        nickname: '布抄秘密基地',
        id: '131680',
        region: '河南',
        vip: false,
        bindPhone: false,
        bindWechat: true
      });
    }
    if (!wx.getStorageSync('wrongList')) {
      wx.setStorageSync('wrongList', []); // 空错题本，与视频一致
    }
  },
  globalData: {
    version: '0.1.0-A',
    subjects: ['语文','数学','英语','物理','化学','生物']
  }
});
