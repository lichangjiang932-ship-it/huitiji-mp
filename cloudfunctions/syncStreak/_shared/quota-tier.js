// quota-tier.js: 按 vipSource 分级配额（云函数共享版本）
//
// 三档：
//   paid       —— 真实付费用户（接入微信支付后回写）   → AI 200 / compose 50 / generate 50
//   mock_trial —— mock 体验版用户（vipOrder.confirm 给的免费白送档） → AI 50 / compose 30 / generate 20
//   <free>     —— 未开通 VIP                          → AI 10 / compose 10 / generate 10
//
// 上线真支付时，只需把 paid 档接入真实订单流，体验版（mock_trial）档无需调整即可继续兜底。

function tierFor(user) {
  const u = user || {};
  if (!u.vip) return { ai: 20, compose: 10, generate: 10, source: 'free' };
  const source = u.vipSource || 'paid';
  if (source === 'paid') return { ai: 200, compose: 50, generate: 50, source: 'paid' };
  if (source === 'mock_trial') return { ai: 50, compose: 30, generate: 20, source: 'mock_trial' };
  // 未知 vipSource：保守按 mock_trial（不要给到 paid 待遇）
  return { ai: 50, compose: 30, generate: 20, source: source };
}

module.exports = { tierFor };
