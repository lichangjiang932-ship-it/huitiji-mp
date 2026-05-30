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

// ★ XP 等级系统 — 7 级
const LEVELS = [
  { level: 1, name: '青铜',  icon: '🥉', minXP: 0,    color: '#cd7f32' },
  { level: 2, name: '白银',  icon: '🥈', minXP: 100,  color: '#c0c0c0' },
  { level: 3, name: '黄金',  icon: '🥇', minXP: 300,  color: '#ffd700' },
  { level: 4, name: '铂金',  icon: '💠', minXP: 800,  color: '#4fc3f7' },
  { level: 5, name: '钻石',  icon: '💎', minXP: 2000, color: '#7c4dff' },
  { level: 6, name: '星耀',  icon: '⭐', minXP: 5000, color: '#ff6d00' },
  { level: 7, name: '王者',  icon: '👑', minXP: 10000,color: '#e53935' },
]

/**
 * 计算 XP：练习 1 次 = 10 XP，连续打卡 1 天 = 5 XP，徽章 = 50 XP
 */
function calculateXP() {
  const streak = getStreak()
  let xp = (streak.totalPractice || 0) * 10
  xp += (streak.longestStreak || 0) * 5
  xp += (streak.badges || []).length * 50
  return xp
}

/**
 * 获取当前等级
 */
function getLevel() {
  const xp = calculateXP()
  let current = LEVELS[0]
  for (let i = LEVELS.length - 1; i >= 0; i--) {
    if (xp >= LEVELS[i].minXP) { current = LEVELS[i]; break }
  }
  const nextIdx = LEVELS.indexOf(current) + 1
  const next = nextIdx < LEVELS.length ? LEVELS[nextIdx] : null
  const progress = next ? Math.round((xp - current.minXP) / (next.minXP - current.minXP) * 100) : 100
  return { ...current, xp, nextLevel: next, progress }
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
    badges: Array.isArray(s.badges) ? s.badges : []
  }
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
 * 获取徽章详情列表
 */
function getBadgeList() {
  const streak = getStreak()
  return streak.badges.map(id => BADGES[id]).filter(Boolean)
}

module.exports = {
  BADGES,
  LEVELS,
  getStreak,
  dailyCheckin,
  recordPractice,
  recordFirstWrong,
  getBadgeList,
  calculateXP,
  getLevel,
}
