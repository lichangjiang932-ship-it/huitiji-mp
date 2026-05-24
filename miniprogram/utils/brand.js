// brand.js: 品牌常量单源
//
// 文案/品牌相关字面量集中在此，避免遍布 wxml/js 的硬编码导致改一次漏几处。
// 当 aiChat / 答疑助手真正上线后，再把 ASSISTANT_NAME 改为实际产品名。

module.exports = {
  BRAND_NAME: '汇题辑',
  AVATAR_FALLBACK: '会',          // 头像兜底字（旧值 '布' 是历史品牌残留）
  ASSISTANT_NAME: '',             // aiChat 助手未上线前留空，调用方需做空值兜底
  SERVICE_WECHAT_ID: 'huitiji-service'
};
