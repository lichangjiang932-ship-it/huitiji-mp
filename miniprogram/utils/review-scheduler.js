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
 * 掌握度数值分与档位标签统一在 utils/mastery.js，此处只负责复习排期。
 */

const M = require('./mastery.js')

// 艾宾浩斯复习间隔（天）
const REVIEW_INTERVALS = [1, 3, 7, 15, 30]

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

// 掌握度数值分 → 统一到 mastery.js（保留同名导出，兼容旧引用）
const calculateMastery = M.calculateMastery

// 掌握度等级文案 → 统一 6 档（完全不懂…信手拈来），由 mastery.js 提供
const getMasteryLabel = M.labelFromScore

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
    msg += `你有 ${overdue.length} 道错题已逾期未复习`
    if (overdue.length > 5) msg += '（快去消灭它们！）'
    msg += '\n'
  }
  if (upcoming.length > 0) {
    msg += `还有 ${upcoming.length} 道错题明天需要复习`
  }
  return msg
}

/**
 * 刷新错题的复习计划（在练习完成后调用）
 * @param {object} item 错题对象
 * @returns {object} 更新后的复习字段
 */
function refreshReviewPlan(item, correct = true) {
  const now = new Date()

  // 「还要练」(correct=false)：这次没掌握。把复习排到最近一档（明天），且**不推进**练习次数。
  // 历史 bug：还要练曾与「会了」共用 +1/拉长间隔逻辑 —— 越点题越晚出现、掌握度虚增，
  // 连点 5 次甚至误解锁「完全掌握」，与教程承诺（降低熟练度并缩短间隔）完全相反。
  if (correct === false) {
    const practiced = item.practiced || 0
    const { nextReviewAt } = calculateNextReview(0, now)
    const mastery = calculateMastery({ ...item, practiced, nextReviewAt, lastCorrect: false })
    return {
      practiced,
      lastReviewedAt: now.toISOString(),
      nextReviewAt: nextReviewAt ? nextReviewAt.toISOString() : null,
      mastery,
      reviewIntervalIndex: 0,
    }
  }

  // 「会了」(correct=true，默认；兼容旧的无参调用)：推进到下一档间隔，练习次数 +1。
  const practiced = (item.practiced || 0) + 1
  const { nextReviewAt } = calculateNextReview(practiced, now)
  const mastery = calculateMastery({ ...item, practiced, nextReviewAt, lastCorrect: true })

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
