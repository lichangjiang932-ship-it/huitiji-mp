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

const { debounce } = require('./throttle')
const Log = require('../utils/log.js');

const STREAK_KEY = 'streak'

// 全站去 emoji：BADGES.icon 字段已删（profile/toast 都不再读 icon，全用 name chip）
const BADGES = {
  firstWrong: { id: 'firstWrong', name: '初次录入', desc: '录入第一道错题' },
  streak7: { id: 'streak7', name: '坚持7天', desc: '连续 7 天使用' },
  streak30: { id: 'streak30', name: '坚持30天', desc: '连续 30 天使用' },
  kill50: { id: 'kill50', name: '消灭50题', desc: '累计练习 50 次' },
  kill100: { id: 'kill100', name: '消灭100题', desc: '累计练习 100 次' },
  master: { id: 'master', name: '完全掌握', desc: '某道题练习 5 次以上' },
  composer: { id: 'composer', name: '组卷达人', desc: '生成过试卷' },
  allRounder: { id: 'allRounder', name: '全科覆盖', desc: '录入过 5 个以上学科' },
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
  try { wx.vibrateShort && wx.vibrateShort({ type: 'medium' }) } catch (e) { Log.warn('[streak] _flushUnlockQueue 失败', e); }
  const title = names.length === 1
    ? `解锁成就：${names[0]}`
    : `解锁 ${names.length} 个成就：${names.join('、')}`
  try { wx.showToast({ title, icon: 'none', duration: 2200 }) } catch (e) { Log.warn('[streak] _flushUnlockQueue 失败', e); }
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
  _scheduleCloudSync()
}

// 2026-06-01: 云端持久化
// - quickstart 在 onLaunch 回吐云端 streak → mergeFromCloud 做大并集合并 → 写本地（_silentSave，不触发上行）
// - 每次本地 saveStreak 后 schedule 一次上行，防抖 2 秒批量调 syncStreak
// - 服务端再做一次取大并集（防回退/并发覆盖）
const NUMERIC_FIELDS = ['currentStreak', 'longestStreak', 'totalPractice']
const ARRAY_FIELDS = ['badges', 'subjects']
let _suspendCloudSync = false   // mergeFromCloud 期间临时暂停，防止「云端→本地→上行」回环

// 防抖 2 秒上行：连续 saveStreak 只在最后一次后批量调一次 syncStreak
const _scheduleCloudSyncDebounced = debounce(_flushCloudSync, 2000)

function _silentSave(streak) {
  _suspendCloudSync = true
  try { wx.setStorageSync(STREAK_KEY, streak) } catch (e) { Log.warn('[streak] _silentSave 失败', e); }
  _suspendCloudSync = false
}

function _scheduleCloudSync() {
  if (_suspendCloudSync) return
  _scheduleCloudSyncDebounced()
}

function _flushCloudSync() {
  // 仅在云开发可用且已登录态时上行
  if (typeof wx === 'undefined' || !wx.cloud || !wx.cloud.callFunction) return
  let app
  try { app = getApp() } catch (e) { return }
  if (!app || !app.globalData || app.globalData.privacyAgreed !== true) return
  let cur
  try { cur = getStreak() } catch (e) { return }
  // 仅传增量「白名单」字段——服务端会合并到 users.streak
  const patch = {
    currentStreak: cur.currentStreak,
    longestStreak: cur.longestStreak,
    lastActiveDate: cur.lastActiveDate,
    totalPractice: cur.totalPractice,
    badges: cur.badges,
    subjects: cur.subjects,
  }
  try {
    wx.cloud.callFunction({
      name: 'syncStreak',
      data: { patch },
      success: () => {},
      fail: () => {},  // 失败静默——下次 saveStreak 仍会调度新一次上行
    })
  } catch (e) { Log.warn('[streak] 云端备份连续天数失败', e); }
}

/**
 * 把云端 streak 合并到本地（大并集合并）
 * - 数值字段：取较大值（永不回退）
 * - badges / subjects：取并集（永不丢成就）
 * - lastActiveDate：取较新（YYYY-MM-DD 字典序）
 * 合并写入用 _silentSave，避免触发回环上传。
 */
function mergeFromCloud(remote) {
  if (!remote || typeof remote !== 'object') return getStreak()
  const local = getStreak()
  const merged = { ...local }
  for (const k of NUMERIC_FIELDS) {
    const a = Number(local[k]) || 0
    const b = Number(remote[k]) || 0
    merged[k] = Math.max(a, b)
  }
  const dA = typeof local.lastActiveDate === 'string' ? local.lastActiveDate : ''
  const dB = typeof remote.lastActiveDate === 'string' ? remote.lastActiveDate : ''
  merged.lastActiveDate = (dB > dA) ? dB : dA
  // currentStreak 用合并后的 lastActiveDate 校正：若该日期既非今天也非昨天，说明已断签，
  // Math.max 取回的旧高值是失效的——归 0，让下次 dailyCheckin 重新起算。
  // longestStreak 不动（NUMERIC_FIELDS 已 Math.max，永不回退）。
  if (merged.lastActiveDate !== localDateKey(0) && merged.lastActiveDate !== localDateKey(-1)) {
    merged.currentStreak = 0
  }
  for (const k of ARRAY_FIELDS) {
    const set = new Set()
    for (const v of (Array.isArray(local[k]) ? local[k] : [])) if (typeof v === 'string') set.add(v)
    for (const v of (Array.isArray(remote[k]) ? remote[k] : [])) if (typeof v === 'string') set.add(v)
    merged[k] = Array.from(set)
  }
  _silentSave(merged)
  return merged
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

  // 检查连续打卡徽章——走 _enqueueUnlockToast 统一无 emoji + 单帧合并展示
  // (历史 bug：原本各自 vibrate+showToast，与 unlock 链路并发解锁时震动叠加 / toast 被后写覆盖)
  if (streak.currentStreak >= 7 && !streak.badges.includes('streak7')) {
    streak.badges.push('streak7')
    _enqueueUnlockToast(BADGES.streak7.name)
  }
  if (streak.currentStreak >= 30 && !streak.badges.includes('streak30')) {
    streak.badges.push('streak30')
    _enqueueUnlockToast(BADGES.streak30.name)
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

  // 走 _enqueueUnlockToast 统一队列（与 unlock/dailyCheckin 一致）：
  // 同一链路并发解锁（如练第 5 次同时触发 master + kill50）时合并成一条 toast，
  // 不再互相覆盖；文案口径也统一为「解锁成就」。
  if (streak.totalPractice >= 50 && !streak.badges.includes('kill50')) {
    streak.badges.push('kill50')
    _enqueueUnlockToast(BADGES.kill50.name)
  }
  if (streak.totalPractice >= 100 && !streak.badges.includes('kill100')) {
    streak.badges.push('kill100')
    _enqueueUnlockToast(BADGES.kill100.name)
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
  mergeFromCloud,
}
