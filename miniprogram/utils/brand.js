// brand.js: 品牌常量单源
//
// 文案/品牌相关字面量集中在此，避免遍布 wxml/js 的硬编码导致改一次漏几处。
// 当 aiChat / 答疑助手真正上线后，再把 ASSISTANT_NAME 改为实际产品名。

module.exports = {
  BRAND_NAME: '汇题辑',
  AVATAR_FALLBACK: '会',          // 头像兜底字（旧值 '布' 是历史品牌残留）
  ASSISTANT_NAME: '',             // aiChat 助手未上线前留空，调用方需做空值兜底
  SERVICE_WECHAT_ID: 'huitiji-service',
  // P4-1: 未上线功能的统一灰态文案 —— 弹窗 title/content。
  // 散落在 home.js / scan.js / erase.js / preview.js 的「功能开发中 / 试卷擦除...预计下个版本上线」字面量统一收口于此，
  // 真正上线时只需置空对应 feature-flag，无需再 grep 改文案。
  FEAT_SOON_TITLE: '功能开发中',
  FEAT_SOON_TEXT: '该功能正在内测，预计下个版本开放，敬请期待。'
};
