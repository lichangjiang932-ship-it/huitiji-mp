/**
 * 学习激励系统 — 连续打卡 + 徽章 + 统计
 *
 * 存储：wx.getStorageSync('streak')
 * 结构：{ currentStreak, longestStreak, lastActiveDate, totalPractice, badges: [] }
 *
 * 徽章定义：
 *   - 初次录入：录入第一道错题
 *   - 坚持7天：连续 7 天使用
 *   - 消灭50题：累计练习 50 次
 *   - 消灭100题：累计练习 100 次
 *   - 全部掌握：某道题练习 5 次以上
 *   - 组卷达人：生成过试卷
 *   - 全科覆盖：录入过 5 个以上学科的错题
 */

const STREAK_KEY = 'streak'

const BADGES = {
  firstWrong: { id: 'firstWrong', name: '初次录入', icon: '🌱', desc: '录入第一道错题' },
  streak7: { id: 'streak7', name: '坚持7天', icon: '🔥', desc: '连续 7 天使用' },
  streak30: { id: 'streak30', name: '坚持30天', icon: '🌟', desc: '连续 30 天使用' },
  kill50: { id: 'kill50', name: '消灭50题', icon: '⚡', desc: '累计练习 50 次' },
  kill100: { id: 'kill100', name: '消灭100题', icon: '💎', desc: '累计练习 100 次' },
  master: { id: 'master', name: '完全掌握', icon: '👑', desc: '某道题练习 5 次以上' },
  composer: { id: 'composer', name: '组卷达人', icon: '📝', desc: '生成过试卷' },
  allRounder: { id: 'allRounder', name: '全科覆盖', icon: '🎯', desc: '录入过 5 个以上学科' },
}

function localDateKey(offsetDays = 0) {
  const d = new Date(Date.now() + offsetDays * 86400000)
  const y = d.getFullYear()
  const m = String(d.getMonth() + 1).padStart(2, '0')
  const day = String(d.getDate()).padStart(2, '0')
  return `${y}-${m}-${day}`
}

function getStreak() {
  let s = {}
  try { s = wx.getStorageSync(STREAK_KEY) || {} } catch (e) { s = {} }
  // 规范化字段：老数据/部分写入可能缺 badges，直接 .includes 会 TypeError 拖垮 onShow
  return {
    currentStreak: s.currentStreak || 0,
    longestStreak: s.longestStreak || 0,
    lastActiveDate: s.lastActiveDate || '',
    totalPractice: s.totalPractice || 0,
    badges: Array.isArray(s.badges) ? s.badges : [],
    // 全科覆盖徽章用：累计录入过的不同学科
    subjects: Array.isArray(s.subjects) ? s.subjects : []
  }
}

// audit4 P2-2: unlock 队列 + 单帧合并展示。
// 历史教训：原本每解锁一个徽章立刻 showToast+vibrateShort，并发解锁多个时
// 后一个 toast 覆盖前一个、震动也叠加，用户只看到最后一个。
// 改为：unlock 立刻持久化 + 入队，下一 tick 合并展示一条 "解锁 N 个成就：X、Y" toast，
// 单次震动。tick 用 setTimeout(0) — 同一同步链路里的多次 unlock 会被合并。
const _unlockQueue = []
let _unlockFlushScheduled = false

function _flushUnlockQueue() {
  _unlockFlushScheduled = false
  if (!_unlockQueue.length) return
  const names = _unlockQueue.splice(0, _unlockQueue.length)
  try { wx.vibrateShort && wx.vibrateShort({ type: 'medium' }) } catch (e) {}
  const title = names.length === 1
    ? `解锁成就：${names[0]}`
    : `解锁 ${names.length} 个成就：${names.join('、')}`
  try { wx.showToast({ title, icon: 'none', duration: 2200 }) } catch (e) {}
}

function _enqueueUnlockToast(name) {
  _unlockQueue.push(name)
  if (_unlockFlushScheduled) return
  _unlockFlushScheduled = true
  // 优先 wx.nextTick；测试环境/极端兜底用 setTimeout(0)
  if (typeof wx !== 'undefined' && typeof wx.nextTick === 'function') {
    wx.nextTick(_flushUnlockQueue)
  } else {
    setTimeout(_flushUnlockQueue, 0)
  }
}

/**
 * 通用徽章解锁 —— 幂等，仅首次写入并提示
 * @returns {boolean} 本次是否新解锁
 */
function unlock(id) {
  const badge = BADGES[id]
  if (!badge) return false
  const streak = getStreak()
  if (streak.badges.includes(id)) return false
  streak.badges.push(id)
  saveStreak(streak)
  _enqueueUnlockToast(badge.name)
  return true
}

function saveStreak(streak) {
  wx.setStorageSync(STREAK_KEY, streak)
}

/**
 * 每日打卡 — 在 onShow 时调用
 */
function dailyCheckin() {
  const today = localDateKey()
  const streak = getStreak()

  if (streak.lastActiveDate === today) return streak // 今天已打卡

  const yesterday = localDateKey(-1)
  if (streak.lastActiveDate === yesterday) {
    streak.currentStreak += 1
  } else {
    streak.currentStreak = 1
  }

  streak.lastActiveDate = today
  if (streak.currentStreak > streak.longestStreak) {
    streak.longestStreak = streak.currentStreak
  }

  // 检查连续打卡徽章
  if (streak.currentStreak >= 7 && !streak.badges.includes('streak7')) {
    streak.badges.push('streak7')
    wx.vibrateShort && wx.vibrateShort({ type: 'heavy' })
    wx.showToast({ title: '🎉 获得徽章：坚持7天！', icon: 'none', duration: 2500 })
  }
  if (streak.currentStreak >= 30 && !streak.badges.includes('streak30')) {
    streak.badges.push('streak30')
    wx.vibrateShort && wx.vibrateShort({ type: 'heavy' })
    wx.showToast({ title: '🌟 获得徽章：坚持30天！', icon: 'none', duration: 2500 })
  }
  // ★ 里程碑振动
  if ([3, 5, 10, 20, 50, 100].includes(streak.currentStreak)) {
    wx.vibrateShort && wx.vibrateShort({ type: 'medium' })
  }

  saveStreak(streak)
  return streak
}

/**
 * 记录一次练习
 */
function recordPractice() {
  const streak = getStreak()
  streak.totalPractice += 1

  if (streak.totalPractice >= 50 && !streak.badges.includes('kill50')) {
    streak.badges.push('kill50')
    wx.showToast({ title: '获得徽章：消灭 50 题', icon: 'none', duration: 2000 })
  }
  if (streak.totalPractice >= 100 && !streak.badges.includes('kill100')) {
    streak.badges.push('kill100')
    wx.showToast({ title: '获得徽章：消灭 100 题', icon: 'none', duration: 2000 })
  }

  saveStreak(streak)
}

/**
 * 记录第一次录入
 */
function recordFirstWrong() {
  const streak = getStreak()
  if (!streak.badges.includes('firstWrong')) {
    streak.badges.push('firstWrong')
    saveStreak(streak)
  }
}

/**
 * 完全掌握 —— 某题练习达到 5 次即解锁（在 detail.js 答题后判定）
 */
function recordMastered() {
  return unlock('master')
}

/**
 * 组卷达人 —— 成功生成一次试卷即解锁（在 print.js 导出成功后调用）
 */
function recordCompose() {
  return unlock('composer')
}

/**
 * 全科覆盖 —— 累计录入过 5 个以上不同学科即解锁（在录题成功后按 subject 调用）
 */
function recordSubject(subject) {
  if (!subject) return
  const streak = getStreak()
  if (!streak.subjects.includes(subject)) {
    streak.subjects.push(subject)
    saveStreak(streak)
  }
  if (streak.subjects.length >= 5) unlock('allRounder')
}

/**
 * 获取已获得的徽章详情列表
 */
function getBadgeList() {
  const streak = getStreak()
  return streak.badges.map(id => BADGES[id]).filter(Boolean)
}

/**
 * 获取「全部」成就（含未解锁），按固定顺序返回，供成就浮层展示。
 * 每项 { id, name, desc, earned }——不含 emoji icon（与全站去 emoji 一致）。
 */
function getAllBadges() {
  const earned = getStreak().badges
  return Object.keys(BADGES).map(id => ({
    id,
    name: BADGES[id].name,
    desc: BADGES[id].desc,
    earned: earned.includes(id),
  }))
}

module.exports = {
  BADGES,
  getStreak,
  dailyCheckin,
  recordPractice,
  recordFirstWrong,
  getBadgeList,
  getAllBadges,
  unlock,
  recordMastered,
  recordCompose,
  recordSubject,
}
