// contact.js: 运营主体 / 联系方式 / 协议版本单源
//
// 上线前必须把 ENTITY_NAME / CONTACT_EMAIL / WECHAT_ID / ICP 填成真实值。
// agreement.js onLoad 会校验 ENTITY_NAME 是否仍为占位，若是会弹窗阻断启动。
//
// POLICY_VERSION 与 EFFECTIVE_DATE 联动：
//   - 每次实质性修改条款，POLICY_VERSION +1 且更新 EFFECTIVE_DATE
//   - privacy-modal 会比较老用户存储里的 policyVersion，旧的强制重弹

const PLACEHOLDER_ENTITY = 'TODO_FILL_BEFORE_RELEASE';

module.exports = {
  PLACEHOLDER_ENTITY,
  ENTITY_NAME: PLACEHOLDER_ENTITY,           // 上线前改成真实运营主体全称
  CONTACT_EMAIL: '',                          // 上线前填真实邮箱（无邮箱可留空，UI 自动隐藏邮箱行）
  WECHAT_ID: 'huitiji-service',              // 上线前换成已注册的真实微信号
  ICP: '',                                    // 备案号；无则留空，settings 自动隐藏 ICP 行
  POLICY_VERSION: 3,
  EFFECTIVE_DATE: '2026-05-24',
  isPlaceholderEntity(name) {
    return !name || name === PLACEHOLDER_ENTITY;
  }
};
