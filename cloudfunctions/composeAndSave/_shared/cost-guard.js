// cost-guard.js: 全局每日 AI 成本熔断（审查清单 P0-5 的收尾半项）。
//
// 个人日额度只防得住单用户，防不住脚本批量注册小号刷免费额度。这里在个人配额
// 之外加一道全站总闸：每日全部用户的「计费 AI 调用」总和 ≤ AI_GLOBAL_DAILY_CAP。
//
// 用法：
//   const { assertGlobalAICap } = require('./_shared/cost-guard');
//   const capBlock = await assertGlobalAICap(db);
//   if (capBlock) return capBlock;
//
// 实现：复用 chargeDailyQuota 的原子计数，伪 openid='__global__'、key='cost'，
// 与真实用户桶（docId=<openid>_<key>_<date>）天然不冲突。
//
// 配置：环境变量 AI_GLOBAL_DAILY_CAP（默认 10000；设 0 显式关闭）。
// 注意：计数在扣费前 +1，即使后续失败退款也不回退——按「尝试次数」计，偏保守，
// 这是故意的（熔断语义要防的就是高频重试放大成本）。
const { chargeDailyQuota } = require('./quota');

async function assertGlobalAICap(db) {
  const cap = Number(process.env.AI_GLOBAL_DAILY_CAP) || 10000;
  if (!cap) return null; // 显式设 0 = 关闭
  try {
    const r = await chargeDailyQuota(db, { openid: '__global__', key: 'cost', limit: cap });
    if (r && r.ok) return null;
    return { ok: false, code: 'ai_capacity', msg: 'AI 服务今日调用量已达上限，请明天再试' };
  } catch (_) {
    // db 抖动时 fail-closed：熔断器自身读不到状态，宁可拒也不裸放
    return { ok: false, code: 'ai_capacity', msg: 'AI 服务繁忙，请稍后再试' };
  }
}

module.exports = { assertGlobalAICap };
