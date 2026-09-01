// 隐私协议确认弹窗（单屏）。
// 当前协议是唯一云能力闸门；AI 处理仅由用户主动使用对应功能触发，不另设授权开关。
// 隐私正文保留「未满 14 岁请在监护人陪同下使用」一行合规文案。
// P0-3: POLICY_VERSION 改读 contact.js，老用户版本过期会被强制重弹。
const CONTACT = require('../../utils/contact.js');
const R = require('../../utils/routes.js');
const POLICY_VERSION = CONTACT.POLICY_VERSION;

Component({
  properties: { visible: { type: Boolean, value: false } },
  data: {},
  methods: {
    openAgreement(e) {
      const t = e.currentTarget.dataset.t;
      wx.navigateTo({ url: R.agreement(t) });
    },
    disagree() {
      wx.showModal({
        title: '需要您的同意',
        content: '不同意将无法使用错题匠。是否退出小程序？',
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
      // 微信官方隐私授权是实际能力闸门；只有授权成功后才记录同意并启用云能力。
      if (wx.requirePrivacyAuthorize) {
        wx.requirePrivacyAuthorize({
          success: () => this._finish(),
          fail: () => wx.showToast({ title: '未完成隐私授权，暂不能使用', icon: 'none' })
        });
        return;
      }
      this._finish();
    },
    _finish() {
      wx.setStorageSync('privacyAgreed', {
        v: POLICY_VERSION,
        policyVersion: POLICY_VERSION,   // P0-3: 与 home.js 重弹逻辑同名字段
        at: Date.now()
      });
      // C: 同意即开门——触发云能力初始化（init + 会话 + 离线重传）。幂等，复用 app 内 Promise。
      const app = getApp();
      if (app && app.enableCloudAfterPrivacy) app.enableCloudAfterPrivacy().catch(() => {});
      this.triggerEvent('agreed');
    }
  }
});
