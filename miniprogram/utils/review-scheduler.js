/**
 * 艾宾浩斯遗忘曲线复习调度器
 *
 * 基于遗忘曲线原理：人在学习后 20min/1h/1天/2天/6天/14天/30天 复习效果最佳。
 * 每次复习后，遗忘速度减慢，复习间隔自动拉长。
 *
 * 策略：
 *   practiceCount = 0 → 新题，立刻安排第 1 天复习
 *   practiceCount = 1 → 第 1 次复习完成 → 安排第 3 天
 *   practiceCount = 2 → 第 2 次复习完成 → 安排第 7 天
 *   practiceCount = 3 → 第 3 次复习完成 → 安排第 15 天
 *   practiceCount = 4 → 第 4 次复习完成 → 安排第 30 天
 *   practiceCount >= 5 → 已掌握，不再主动提醒
 *
 * 掌握度计算：综合练习次数、错因类型、难度、距上次复习天数。
 */

// 艾宾浩斯复习间隔（天）
const REVIEW_INTERVALS = [1, 3, 7, 15, 30]

// 掌握度权重
const MASTERY_WEIGHTS = {
  practiceBonus: 15,   // 每次练习加 15 分
  errorTypePenalty: {   // 不同错因的掌握度惩罚
    careless: 0,        // 粗心不扣
    concept: -10,       // 概念不清较重
    method: -5,         // 方法不知中等
    read: -5,           // 审题偏差中等
    forget: -10,        // 遗忘较重
    noid: -15,          // 毫无思路最重
  },
  difficultyPenalty: {   // 难度越大，掌握越慢
    1: 0, 2: -3, 3: -5, 4: -8, 5: -10,
  },
  overduePenalty: 2,     // 每逾期一天扣 2 分
}

/**
 * 计算下次复习时间
 * @param {number} practiceCount 已练习次数
 * @param {Date} lastPracticeAt 上次练习时间
 * @returns {{ nextReviewAt: Date|null, interval: number, overdue: boolean, overdueDays: number }}
 */
function calculateNextReview(practiceCount, lastPracticeAt) {
  const count = Math.min(practiceCount || 0, REVIEW_INTERVALS.length - 1)
  const interval = REVIEW_INTERVALS[count]
  if (!interval) return { nextReviewAt: null, interval: 0, overdue: false, overdueDays: 0 }

  const base = lastPracticeAt ? new Date(lastPracticeAt) : new Date()
  const nextReviewAt = new Date(base.getTime() + interval * 86400000)
  const now = new Date()
  const overdue = now > nextReviewAt
  const overdueDays = overdue ? Math.floor((now - nextReviewAt) / 86400000) : 0

  return { nextReviewAt, interval, overdue, overdueDays }
}

/**
 * 计算掌握度 (0-100)
 * @param {object} item 错题对象
 * @returns {number}
 */
function calculateMastery(item) {
  let score = 30 // 基础分（刚录入）

  // 练习次数加分
  const practiced = Math.min(item.practiced || 0, 5)
  score += practiced * MASTERY_WEIGHTS.practiceBonus
  if (practiced >= 5) score = 100 // 练习 5 次以上 = 完全掌握

  // 错因惩罚
  const errPenalty = MASTERY_WEIGHTS.errorTypePenalty[item.errorType] || 0
  score += errPenalty

  // 难度惩罚
  const diffPenalty = MASTERY_WEIGHTS.difficultyPenalty[item.difficulty] || 0
  score += diffPenalty

  // 逾期惩罚（超期未复习 = 遗忘风险）
  if (item.nextReviewAt) {
    const now = new Date()
    const nextReview = new Date(item.nextReviewAt)
    if (now > nextReview) {
      const overdueDays = Math.floor((now - nextReview) / 86400000)
      score -= Math.min(overdueDays * MASTERY_WEIGHTS.overduePenalty, 30)
    }
  }

  return Math.max(0, Math.min(100, Math.round(score)))
}

/**
 * 掌握度等级文案
 */
function getMasteryLabel(score) {
  if (score >= 90) return { label: '已掌握', color: '#10b981', emoji: '✅' }
  if (score >= 70) return { label: '较熟练', color: '#6366f1', emoji: '💪' }
  if (score >= 50) return { label: '需加强', color: '#f59e0b', emoji: '🔄' }
  if (score >= 30) return { label: '薄弱', color: '#ec4899', emoji: '⚠️' }
  return { label: '未掌握', color: '#ef4444', emoji: '❌' }
}

/**
 * 获取需要复习的错题列表（逾期或即将到期）
 * @param {Array} wrongs 错题数组
 * @returns {{ overdue: Array, upcoming: Array }}
 */
function getReviewQueue(wrongs) {
  const now = new Date()
  const overdue = []
  const upcoming = []

  for (const w of wrongs) {
    if (!w.nextReviewAt) continue
    const reviewDate = new Date(w.nextReviewAt)
    const diffDays = Math.floor((reviewDate - now) / 86400000)

    if (diffDays < 0) {
      overdue.push({ ...w, overdueDays: Math.abs(diffDays) })
    } else if (diffDays <= 1) {
      upcoming.push({ ...w, dueIn: diffDays })
    }
  }

  // 按逾期天数降序（越久越紧急）
  overdue.sort((a, b) => b.overdueDays - a.overdueDays)
  return { overdue, upcoming }
}

/**
 * 生成复习提醒文案
 */
function getReviewMessage(wrongs) {
  const { overdue, upcoming } = getReviewQueue(wrongs)
  const total = overdue.length + upcoming.length

  if (total === 0) return null

  let msg = ''
  if (overdue.length > 0) {
    msg += `🔥 你有 ${overdue.length} 道错题已逾期未复习`
    if (overdue.length > 5) msg += '（快去消灭它们！）'
    msg += '\n'
  }
  if (upcoming.length > 0) {
    msg += `📅 还有 ${upcoming.length} 道错题明天需要复习`
  }
  return msg
}

/**
 * 刷新错题的复习计划（在练习完成后调用）
 * @param {object} item 错题对象
 * @returns {object} 更新后的复习字段
 */
function refreshReviewPlan(item) {
  const practiced = (item.practiced || 0) + 1
  const now = new Date()
  const { nextReviewAt } = calculateNextReview(practiced, now)
  const mastery = calculateMastery({ ...item, practiced, nextReviewAt })

  return {
    practiced,
    lastReviewedAt: now.toISOString(),
    nextReviewAt: nextReviewAt ? nextReviewAt.toISOString() : null,
    mastery,
    reviewIntervalIndex: Math.min(practiced, REVIEW_INTERVALS.length - 1),
  }
}

/**
 * 新录入错题时初始化复习字段
 */
function initialReviewPlan() {
  const now = new Date()
  const { nextReviewAt } = calculateNextReview(0, now)
  return {
    practiced: 0,
    lastReviewedAt: null,
    nextReviewAt: nextReviewAt ? nextReviewAt.toISOString() : null,
    mastery: 30,
    reviewIntervalIndex: 0,
  }
}

module.exports = {
  REVIEW_INTERVALS,
  calculateNextReview,
  calculateMastery,
  getMasteryLabel,
  getReviewQueue,
  getReviewMessage,
  refreshReviewPlan,
  initialReviewPlan,
}
