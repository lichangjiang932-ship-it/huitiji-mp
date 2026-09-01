// settings 兼容页：原主包 settings 已下沉到 packageMore/settings（减主包体积）。
// 保留此页仅为老用户缓存路径 /pages/settings/settings 不报错，onLoad 立即跳转到新路径。
Page({
  onLoad() {
    wx.redirectTo({ url: '/packageMore/settings/settings' });
  }
});
