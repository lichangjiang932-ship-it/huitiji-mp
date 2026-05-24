// P0-3: 默认微信号读 contact.js，避免多处硬编码
const CONTACT = require('../../utils/contact.js');

Component({
  properties: {
    visible: { type: Boolean, value: false },
    // 备用微信号（仅作 fallback；首选是 open-type="contact"）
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
    // J7: 删 callPhone — 4000000000 是空号，删假电话避免投诉
  }
});
