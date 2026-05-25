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

const _cache = Object.assign({}, _FLAGS);

function getFlag(name) {
  if (!name || typeof name !== 'string') return false;
  return !!_cache[name];
}

// 保持原有写法（直接 require 拿对象）向后兼容：导出 flags + getFlag。
module.exports = Object.assign({}, _FLAGS, { getFlag });
