Component({
  properties: { visible: { type: Boolean, value: false } },
  methods: {
    openAgreement(e) {
      const t = e.currentTarget.dataset.t;
      wx.navigateTo({ url: '/pages/agreement/agreement?type=' + t });
    },
    disagree() {
      wx.showModal({
        title: '需要您的同意',
        content: '不同意将无法使用汇题辑。是否退出小程序？',
        confirmText: '退出',
        cancelText: '再看看',
        success: (r) => {
          if (r.confirm) {
            // 微信无法真的退出，最多关闭窗口
            wx.exitMiniProgram && wx.exitMiniProgram();
          }
        }
      });
    },
    agree() {
      wx.setStorageSync('privacyAgreed', { v: 1, at: Date.now() });
      // 微信原生隐私接口
      if (wx.requirePrivacyAuthorize) {
        wx.requirePrivacyAuthorize({
          success: () => this.triggerEvent('agreed'),
          fail: () => this.triggerEvent('agreed')
        });
      } else {
        this.triggerEvent('agreed');
      }
    }
  }
});
