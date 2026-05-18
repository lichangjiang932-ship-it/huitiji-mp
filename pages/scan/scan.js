Page({
  data: { scanning: false },
  back() { wx.navigateBack(); },
  scan() {
    this.setData({ scanning: true });
    wx.scanCode({
      onlyFromCamera: false,
      success: (r) => {
        this.setData({ scanning: false });
        wx.showModal({
          title: '扫描结果',
          content: r.result,
          confirmText: '查看批改',
          success: (m) => {
            if (m.confirm) wx.showToast({ title: '需后端批改接口', icon: 'none' });
          }
        });
      },
      fail: () => this.setData({ scanning: false })
    });
  }
});
