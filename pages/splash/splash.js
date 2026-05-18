Page({
  onLoad() {
    setTimeout(() => {
      if (!wx.getStorageSync('onboardingDone')) {
        wx.reLaunch({ url: '/pages/onboarding/onboarding' });
      } else {
        wx.reLaunch({ url: '/pages/home/home' });
      }
    }, 1500);
  }
});
