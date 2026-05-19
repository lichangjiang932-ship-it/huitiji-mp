Page({
  data: { scanning: false },
  back() { wx.navigateBack(); },
  scan() {
    this.setData({ scanning: true });
    wx.scanCode({
      onlyFromCamera: false,
      success: (r) => {
        this.setData({ scanning: false });
        // F9: 后端批改功能未上线，老实告知，不再画假饼
        wx.showModal({
          title: '扫描结果',
          content: (r.result || '').slice(0, 200),
          showCancel: false,
          confirmText: '我知道了'
        });
        // 留个埋点位（后端开通后这里改成 navigateTo 批改详情页）
      },
      fail: () => this.setData({ scanning: false })
    });
  }
});
