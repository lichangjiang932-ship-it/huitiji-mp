// 兼容开发者工具保存的旧编译路径；正式入口已迁移到 packageMore 分包。
Page({
  onLoad() {
    wx.redirectTo({ url: '/packageMore/settings/settings' });
  }
});
