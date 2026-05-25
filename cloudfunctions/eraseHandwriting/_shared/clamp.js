// clamp.js: 数值字段边界钳，统一防滥用
//
// 约束：
//   mastery       ∈ [0, 100]      （百分制掌握度）
//   practiced     ∈ [0, 100000]   （练习次数，10w 已够极端）
//   lastPracticeAt∈ [0, now+86400_000]  （时间戳；允许未来 1 天兜底时钟漂移）
//
// 用法：
//   const C = require('./_shared/clamp');
//   patch.mastery = C.clampField('mastery', patch.mastery);
//
//   // _.inc 模式不允许 lastPracticeAt（时间戳 inc 没意义且会越界）
//   if (C.isIncBlocked(k)) skip;

function toNum(v) {
  const n = Number(v);
  return Number.isFinite(n) ? n : 0;
}

const RANGES = {
  mastery: [0, 100],
  practiced: [0, 100_000],
  // lastPracticeAt 上界依调用方动态算（now + 86400_000）
};

function clamp(n, lo, hi) {
  if (n < lo) return lo;
  if (n > hi) return hi;
  return n;
}

function clampField(k, v, now) {
  const n = toNum(v);
  if (k === 'lastPracticeAt') {
    const t = now || Date.now();
    return clamp(n, 0, t + 86_400_000);
  }
  const r = RANGES[k];
  if (!r) return n;
  return clamp(n, r[0], r[1]);
}

// 禁止走 _.inc 的字段（时间戳类）：避免 client 传 inc:{lastPracticeAt:9999999999}
// 把记录推到极远未来；时间戳应当 set 不应 inc。
const INC_BLOCKED = new Set(['lastPracticeAt']);
function isIncBlocked(k) {
  return INC_BLOCKED.has(k);
}

module.exports = { clampField, isIncBlocked, RANGES };
