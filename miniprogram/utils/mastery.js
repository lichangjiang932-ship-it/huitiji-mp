/**
 * 熟练度（掌握度）单一口径模块
 *
 * 全项目「熟练度等级」只此一份定义，detail / analysis / method 三处统一引用，
 * 避免标签体系分裂（历史上 detail 用 5 档数字、analysis/method 用 6 档文字且只看练习次数）。
 *
 * 设计：
 *   - 数值分 0-100：calculateMastery() 综合 练习次数 / 错因 / 难度 / 逾期天数。
 *   - 6 档进阶标签：完全不懂 → 略懂 → 基本懂 → 完全懂 → 举一反三 → 信手拈来。
 *   - 由「数值分」映射到「档位」，所以错因/难度/逾期真正参与分档（不再只数练习次数）。
 *   - 两条业务修正：① 从未练习一律「完全不懂」；② 练 ≥2 次但最近一次仍错，上限拉回「基本懂」。
 */

// —— 掌握度权重（原 review-scheduler 内部常量，集中到此） ——
const MASTERY_WEIGHTS = {
  practiceBonus: 15,    // 每次练习加 15 分
  errorTypePenalty: {   // 不同错因的掌握度惩罚
    careless: 0,        // 粗心不扣
    concept: -10,       // 概念不清较重
    method: -5,         // 方法不知中等
    read: -5,           // 审题偏差中等
    forget: -10,        // 遗忘较重
    noid: -15,          // 毫无思路最重
  },
  difficultyPenalty: {  // 难度越大，掌握越慢
    1: 0, 2: -3, 3: -5, 4: -8, 5: -10,
  },
  overduePenalty: 2,    // 每逾期一天扣 2 分（上限 -30）
};

/**
 * 计算掌握度数值分 (0-100)
 * @param {object} item 错题对象
 * @returns {number}
 */
function calculateMastery(item) {
  const it = item || {};
  let score = 30; // 基础分（刚录入）

  // 练习次数加分（封顶 5 次）
  const practiced = Math.min(it.practiced || 0, 5);
  score += practiced * MASTERY_WEIGHTS.practiceBonus;
  if (practiced >= 5) score = 100; // 练满 5 次 = 完全掌握

  // 错因惩罚
  score += MASTERY_WEIGHTS.errorTypePenalty[it.errorType] || 0;

  // 难度惩罚
  score += MASTERY_WEIGHTS.difficultyPenalty[it.difficulty] || 0;

  // 逾期惩罚（超期未复习 = 遗忘风险）
  if (it.nextReviewAt) {
    const now = Date.now();
    const next = new Date(it.nextReviewAt).getTime();
    if (now > next) {
      const overdueDays = Math.floor((now - next) / 86400000);
      score -= Math.min(overdueDays * MASTERY_WEIGHTS.overduePenalty, 30);
    }
  }

  return Math.max(0, Math.min(100, Math.round(score)));
}

// —— 6 档标签 · 颜色随档位由红 → 绿渐变 ——
const TIERS = [
  { key: 'none',  label: '完全不懂', color: '#ef4444' },
  { key: 'low',   label: '略懂',     color: '#f97316' },
  { key: 'basic', label: '基本懂',   color: '#f59e0b' },
  { key: 'fair',  label: '完全懂',   color: '#3b82f6' },
  { key: 'good',  label: '举一反三', color: '#14b8a6' },
  { key: 'top',   label: '信手拈来', color: '#10b981' },
];

// 仅标签数组（analysis 图表 X 轴 / method 弱项判定用，顺序 = 由弱到强）
const MASTERY_LABELS = TIERS.map(t => t.label);

// 「待巩固 / 弱项」档位：完全不懂 + 略懂
const WEAK_LABELS = [TIERS[0].label, TIERS[1].label];

// 分档阈值：对齐练习加分节奏（practiced 0→30,1→45,2→60,3→75,4→90,5→100），
// 取相邻分数中点；错因/难度/逾期惩罚把临界题往下挤一档，正是想要的效果。
const TIER_THRESHOLDS = [38, 53, 68, 83, 96]; // ≥ 该分进入下一档

/**
 * 数值分 → 档位下标 (0..5)
 */
function tierIndexFromScore(score) {
  const s = Math.max(0, Math.min(100, Number(score) || 0));
  let idx = 0;
  for (let i = 0; i < TIER_THRESHOLDS.length; i++) {
    if (s >= TIER_THRESHOLDS[i]) idx = i + 1;
  }
  return idx;
}

/**
 * 错题对象 → 档位下标 (0..5)，含两条业务修正
 */
function tierIndexOf(item) {
  const it = item || {};
  const practiced = it.practiced || 0;
  // ① 从未练习：无论分数（base 30 只是占位）一律「完全不懂」
  if (practiced === 0) return 0;
  let idx = tierIndexFromScore(calculateMastery(it));
  // ② 练 ≥2 次但最近一次仍错 → 上限拉回「基本懂」，避免虚高
  if (practiced >= 2 && it.lastCorrect === false && idx > 2) idx = 2;
  return idx;
}

/**
 * 数值分 → { index, label, color }
 * （detail 进度条用：传入已算好的 mastery 分数）
 */
function labelFromScore(score) {
  const idx = tierIndexFromScore(score);
  const t = TIERS[idx];
  return { index: idx, label: t.label, color: t.color };
}

// 档位 → 展示百分比：6 档均分 0/20/40/60/80/100。
// 「完全不懂」= 0%（与"练习 0 次"一致，避免出现"完全不懂却 30%"的违和），
// 「信手拈来」= 100%。展示用，与内部 0-100 数值分（base 30）解耦。
function percentOfIndex(idx) {
  return Math.round((idx / (TIERS.length - 1)) * 100);
}

/**
 * 错题对象 → { index, label, color, score, percent }
 * （单一入口：含修正 + 重算分数，detail/analysis/method 推荐用此）
 * - score：内部 0-100 数值分（驱动分档/优先级）
 * - percent：按档位对齐的展示百分比（进度条/文案用）
 */
function tierOf(item) {
  const score = calculateMastery(item);
  const idx = tierIndexOf(item);
  const t = TIERS[idx];
  return { index: idx, label: t.label, color: t.color, score, percent: percentOfIndex(idx) };
}

/**
 * 错题对象 → 档位标签字符串（analysis 分桶 / method 弱项计数用）
 */
function labelOf(item) {
  return TIERS[tierIndexOf(item)].label;
}

module.exports = {
  MASTERY_WEIGHTS,
  calculateMastery,
  TIERS,
  MASTERY_LABELS,
  WEAK_LABELS,
  TIER_THRESHOLDS,
  tierIndexFromScore,
  tierIndexOf,
  percentOfIndex,
  labelFromScore,
  tierOf,
  labelOf,
};
