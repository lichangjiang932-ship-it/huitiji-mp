// utils/feature-flags.js · 未上线功能集中开关
// 开关 false = "开发中"灰态 + 统一提示弹窗;
// 等真功能上线时把对应项改 true 即可。
module.exports = {
  erase: false,        // 试卷擦除暂未上线
  scanCorrect: false,  // 扫码批改暂未上线
  aiChat: false,       // AI 对话暂未上线
  debug: false,        // 调试模式：settings 页 perf 面板入口、译后面板等隐藏入口是否可见
};
