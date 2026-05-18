Component({
  properties: {
    visible: { type: Boolean, value: false },
    wechatId: { type: String, value: 'bucao-service' }
  },
  methods: {
    close() { this.triggerEvent('close'); },
    copyId() {
      wx.setClipboardData({
        data: this.data.wechatId,
        success: () => wx.showToast({ title: '微信号已复制' })
      });
    },
    callPhone() {
      wx.makePhoneCall({
        phoneNumber: '400-000-0000',
        fail: () => wx.showToast({ title: '取消', icon: 'none' })
      });
    }
  }
});
