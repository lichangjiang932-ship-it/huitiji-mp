Page({
  onLoad() {
    this._routeCancelled = false;
    this._routeTimer = setTimeout(() => {
      this._routeTimer = null;
      if (this._routeCancelled) return;
      if (!wx.getStorageSync('onboardingDone')) {
        wx.reLaunch({ url: '/pages/onboarding/onboarding' });
      } else {
        wx.reLaunch({ url: '/pages/home/home' });
      }
    }, 1500);
  },
  onUnload() {
    this._routeCancelled = true;
    if (this._routeTimer) {
      clearTimeout(this._routeTimer);
      this._routeTimer = null;
    }
  }
});
