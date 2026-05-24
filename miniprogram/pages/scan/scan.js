Page({
  data: { scanning: false },
  onLoad() {
    // U11: 扫码批改未上线，进页即提示并返回
    wx.showModal({
      title: '功能开发中',
      content: '试卷擦除/扫码批改正在测试，预计下个版本上线',
      showCancel: false,
      success: () => wx.navigateBack({ delta: 1 })
    });
  },
  back() { wx.navigateBack(); },
  scan() {
    wx.showModal({
      title: '功能开发中',
      content: '试卷擦除/扫码批改正在测试，预计下个版本上线',
      showCancel: false
    });
  }
});
