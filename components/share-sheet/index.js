Component({
  properties: {
    visible: { type: Boolean, value: false }
  },
  data: {
    items: [
      { key: 'wx',      label: '微信',     color: '#3ec28f', icon: 'wechat' },
      { key: 'moments', label: '朋友圈',   color: '#3ec28f', icon: 'moments' },
      { key: 'qq',      label: 'QQ',       color: '#5ba8f5', iconText: 'Q' }
    ]
  },
  methods: {
    close() { this.triggerEvent('close'); },
    tap(e) {
      const k = e.currentTarget.dataset.k;
      if (k === 'wx' || k === 'moments') {
        wx.showShareMenu({ withShareTicket: true });
        wx.showToast({ title: '请使用右上角分享', icon: 'none' });
      } else {
        wx.showToast({ title: '暂不支持 QQ 分享', icon: 'none' });
      }
      this.triggerEvent('close');
    }
  }
});
