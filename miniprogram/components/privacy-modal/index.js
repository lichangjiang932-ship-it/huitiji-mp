// P2: 未满 14 岁需监护人协助流程
// P0-3: POLICY_VERSION 改读 contact.js，老用户版本过期会被强制重弹
//        开关：PRIVACY_FORCE_REPROMPT 为 true 时启用升级重弹。
const CONTACT = require('../../utils/contact.js');
const POLICY_VERSION = CONTACT.POLICY_VERSION;

Component({
  properties: { visible: { type: Boolean, value: false } },
  data: {
    step: 'main',        // main | age | minor
    ageChecked: '',      // 'adult' | 'minor'
    guardianConfirmed: false,
    aiConsented: false   // 儿童路径第三项：同意送第三方 AI
  },
  methods: {
    toggleAiConsent() {
      this.setData({ aiConsented: !this.data.aiConsented });
    },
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
    // 主屏「同意并继续」→ 进入年龄确认
    agree() {
      this.setData({ step: 'age' });
    },
    pickAge(e) {
      const v = e.currentTarget.dataset.v;
      if (v === 'adult') {
        this._finish('adult');
      } else {
        this.setData({ step: 'minor' });
      }
    },
    toggleGuardian() {
      this.setData({ guardianConfirmed: !this.data.guardianConfirmed });
    },
    confirmMinor() {
      if (!this.data.guardianConfirmed) {
        wx.showToast({ title: '请先勾选监护人同意', icon: 'none' });
        return;
      }
      this._finish('minor');
    },
    backToAge() {
      this.setData({ step: 'age', guardianConfirmed: false, aiConsented: false });
    },
    _finish(ageGroup) {
      wx.setStorageSync('privacyAgreed', {
        v: POLICY_VERSION,
        policyVersion: POLICY_VERSION,   // P0-3: 与 home.js 重弹逻辑同名字段
        at: Date.now(),
        ageGroup,    // 'adult' | 'minor'
        guardian: ageGroup === 'minor',
        // 第三方 AI 同意：成年默认随主协议同意；儿童需监护人单独勾选
        aiConsent: ageGroup === 'minor' ? !!this.data.aiConsented : true
      });
      if (wx.requirePrivacyAuthorize) {
        wx.requirePrivacyAuthorize({
          success: () => this.triggerEvent('agreed', { ageGroup }),
          fail: () => this.triggerEvent('agreed', { ageGroup })
        });
      } else {
        this.triggerEvent('agreed', { ageGroup });
      }
    }
  }
});
