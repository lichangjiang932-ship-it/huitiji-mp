// 隐私协议确认弹窗（单屏）。
// 当前协议是唯一云能力闸门；AI 处理仅由用户主动使用对应功能触发，不另设授权开关。
// 隐私正文保留「未满 14 岁请在监护人陪同下使用」一行合规文案。
// P0-3: POLICY_VERSION 改读 contact.js，老用户版本过期会被强制重弹。
const CONTACT = require('../../utils/contact.js');
const POLICY_VERSION = CONTACT.POLICY_VERSION;

Component({
  properties: { visible: { type: Boolean, value: false } },
  data: {},
  methods: {
    openAgreement(e) {
      const t = e.currentTarget.dataset.t;
      wx.navigateTo({ url: '/packageHelp/agreement/agreement?type=' + t });
    },
    disagree() {
      wx.showModal({
        title: '需要您的同意',
        content: '不同意将无法使用汇题辑。是否退出小程序？',
        confirmText: '退出',
        cancelText: '再看看',
        success: (r) => {
          if (r.confirm) {
            wx.exitMiniProgram && wx.exitMiniProgram();
          }
        }
      });
    },
    agree() {
      this._finish();
    },
    _finish() {
      wx.setStorageSync('privacyAgreed', {
        v: POLICY_VERSION,
        policyVersion: POLICY_VERSION,   // P0-3: 与 home.js 重弹逻辑同名字段
        at: Date.now(),
        ageGroup: 'adult',
        aiConsent: true
      });
      // C: 同意即开门——触发云能力初始化（init + 会话 + 离线重传）。幂等，复用 app 内 Promise。
      try {
        const app = getApp();
        app && app.enableCloudAfterPrivacy && app.enableCloudAfterPrivacy().catch(() => {});
      } catch (e) {}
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
