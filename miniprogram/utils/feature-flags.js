// utils/feature-flags.js · 未上线功能集中开关
// 开关 false = "开发中"灰态 + 统一提示弹窗;
// 等真功能上线时把对应项改 true 即可。
//
// P1-1: 提供 getFlag(name) 同步访问 + 内部缓存（供未来云端动态开关接管）。
//       目前仍读静态 _FLAGS；后续可在不改调用点的前提下换成云端配置。
const _FLAGS = {
  extract: true,       // 试题提取（原名试卷擦除，audit5 改名启用）
  erase: false,        // 试卷擦除已废弃（保留常量以防其它代码引用报错）
  scanCorrect: false,  // 扫码批改暂未上线
  aiChat: false,       // AI 对话暂未上线
  debug: false,        // 调试模式：settings 页 perf 面板入口、译后面板等隐藏入口是否可见
};

// ===== 订阅消息（复习提醒）配置 =====
// TODO(产品/运营)：模板 ID 需在「微信公众平台 → 功能 → 订阅消息 → 我的模板」
// 申请「学习提醒/待办提醒」类目模板后获得，格式形如 'AT0123...'（43 位）。
// 申请到后：
//   1. 把模板 ID 填进下面的 REVIEW_REMIND_TMPL_IDS 数组；
//   2. 后端补 sendSubscribeMessage 下发逻辑（云函数侧，另开任务）。
// 在此之前 reviewRemind 能力视为「未开放」——**必须显式告知用户**，
// 不要静默 return：否则用户点「去开启」毫无反应，像是 bug。
const REVIEW_REMIND_TMPL_IDS = [];

// 复习提醒是否可用：仅当配置了至少一个模板 ID 才算开放。
function reviewRemindEnabled() {
  return REVIEW_REMIND_TMPL_IDS.length > 0;
}

// 未开放时统一文案，设置页/首页入口共用，避免各处各写一套。
const REVIEW_REMIND_DISABLED_TEXT = '提醒功能未开放';

const _cache = Object.assign({}, _FLAGS);

function getFlag(name) {
  if (!name || typeof name !== 'string') return false;
  return !!_cache[name];
}

// 保持原有写法（直接 require 拿对象）向后兼容：导出 flags + getFlag。
module.exports = Object.assign({}, _FLAGS, {
  getFlag,
  REVIEW_REMIND_TMPL_IDS,
  reviewRemindEnabled,
  REVIEW_REMIND_DISABLED_TEXT
});
