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
  ENTITY_NAME: '苏州市达匠智能科技有限责任公司',  // 营业执照全称（2026-06-11 主体落地）
  CONTACT_EMAIL: '2116164179@qq.com',         // 客服邮箱
  WECHAT_ID: 'YUWYN_2573',              // 客服微信号
  ICP: '',                                    // 备案号；备案通过后回填（留空时 settings 自动隐藏 ICP 行）
  // v5（2026-06-11）：运营主体由占位符落为真实公司 + 第三方 AI 主体写实（小米 MiMo 开放平台）
  // + 协议口径对齐「零打扰」模型（无单独 AI 授权开关，仅主动使用 AI 功能时发送数据）。
  // 实质性变更：直接跳到 5（开发期设备可能存过 4 的同意记录），所有老设备重新弹协议。
  POLICY_VERSION: 5,
  EFFECTIVE_DATE: '2026-06-11',
  isPlaceholderEntity(name) {
    return !name || name === PLACEHOLDER_ENTITY;
  }
};
