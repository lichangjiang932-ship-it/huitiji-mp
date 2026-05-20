// P1: 隐私政策版本号，文案更新时 ++，老用户重新弹
// P2: 未满 14 岁需监护人协助流程
const POLICY_VERSION = 2;

Component({
  properties: { visible: { type: Boolean, value: false } },
  data: {
    step: 'main',        // main | age | minor
    ageChecked: '',      // 'adult' | 'minor'
    guardianConfirmed: false
  },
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
      this.setData({ step: 'age', guardianConfirmed: false });
    },
    _finish(ageGroup) {
      wx.setStorageSync('privacyAgreed', {
        v: POLICY_VERSION,
        at: Date.now(),
        ageGroup,    // 'adult' | 'minor'
        guardian: ageGroup === 'minor'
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
