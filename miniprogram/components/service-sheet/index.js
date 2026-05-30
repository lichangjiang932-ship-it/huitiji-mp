const CONTACT = require('../../utils/contact.js');

Component({
  properties: {
    visible: { type: Boolean, value: false },
    wechatId: { type: String, value: CONTACT.WECHAT_ID }
  },
  methods: {
    close() { this.triggerEvent('close'); },
    copyId() {
      wx.setClipboardData({
        data: this.data.wechatId,
        success: () => wx.showToast({ title: '微信号已复制' })
      });
    }
  }
});