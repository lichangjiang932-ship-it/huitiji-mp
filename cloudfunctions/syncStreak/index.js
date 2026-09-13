// syncStreak: 同步本地 streak（连续打卡 + 成就 badges + 总练习数）到云端 users.streak 子文档。
//
// 设计要点：
// - 仅写白名单字段：currentStreak / longestStreak / lastActiveDate / totalPractice / badges / subjects
// - 服务端「取大并集」：数值字段只允许单调增长（防本地脏数据或并发回退）；
//   badges/subjects 与现有云端值取并集（永不丢成就）；lastActiveDate 取较新（字符串字典序，YYYY-MM-DD 单调）
// - 注销账号路径会单独删 users doc，streak 自然消失。2026-09 起补接 account-guard：
//   「注销中」的写入会被拒（免得 deleteAccount 二轮清理还要追这笔迟到写入）；
//   注销**完成**后旧客户端重试仍可能经 ensure-user 重建僵尸档案——墓碑已堵住试用刷新，
//   残余风险仅限 streak 字段本身，软锁 TTL 30min 后自动放行
// - 高频调用：每 2 秒一次（前端防抖），按 openid 写本人 doc
const cloud = require('wx-server-sdk');
cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV });
const db = cloud.database();
const RL = require('./_shared/rate-limit');
const { ensureUser } = require('./_shared/ensure-user');
const { guardNotDeleting } = require('./_shared/account-guard');

const NUMERIC_FIELDS = ['currentStreak', 'longestStreak', 'totalPractice'];

function clampInt(v, max) {
  const n = Number(v);
  if (!Number.isFinite(n) || n < 0) return 0;
  return Math.min(Math.floor(n), max);
}

function sanitizeArray(arr, maxLen, maxItem) {
  if (!Array.isArray(arr)) return [];
  const out = [];
  const seen = new Set();
  for (const v of arr) {
    if (typeof v !== 'string') continue;
    if (v.length === 0 || v.length > maxItem) continue;
    if (seen.has(v)) continue;
    seen.add(v);
    out.push(v);
    if (out.length >= maxLen) break;
  }
  return out;
}

function unionArr(a, b) {
  const set = new Set();
  for (const v of (a || [])) if (typeof v === 'string') set.add(v);
  for (const v of (b || [])) if (typeof v === 'string') set.add(v);
  return Array.from(set);
}

// M9: currentStreak 合理性上界。连续打卡天数最早只能从产品上线日起算，
// 因此 currentStreak ≤ (lastActiveDate − 上线日) 的天数 + 1。
// 客户端把 currentStreak 直接刷到 clampInt 上限(1e6)是脏数据/作弊，服务端据此拒掉。
const LAUNCH_EPOCH_MS = Date.UTC(2024, 0, 1); // 2024-01-01，产品上线前不可能有打卡
function maxPlausibleStreak(lastActiveDate) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(lastActiveDate || '')) return null; // 无锚点日期，无法界定
  const ms = Date.parse(lastActiveDate + 'T00:00:00Z');
  if (!Number.isFinite(ms)) return null;
  if (ms < LAUNCH_EPOCH_MS) return 1;
  return Math.floor((ms - LAUNCH_EPOCH_MS) / 86400000) + 1;
}

exports.main = async (event) => {
  const openid = cloud.getWXContext().OPENID;
  if (!openid) return { ok: false, code: 'unauthenticated' };

  // 限频：每 60 秒最多 20 次（前端防抖 2 秒，服务端宽松兜底）
  if (!await RL.allow(db, 'syncStreak:' + openid, 60_000, 20)) {
    return { ok: false, code: 'rate_limited' };
  }

  // 注销中账号防写污染（与全仓写入口径对齐）
  const _agBlocked = await guardNotDeleting(db, openid);
  if (_agBlocked) return _agBlocked;

  const incoming = (event && typeof event.patch === 'object' && event.patch) || {};

  // 清洗 incoming
  const cleanIncoming = {};
  for (const k of NUMERIC_FIELDS) {
    if (incoming[k] !== undefined) cleanIncoming[k] = clampInt(incoming[k], 1e6);
  }
  if (incoming.lastActiveDate !== undefined) {
    const s = String(incoming.lastActiveDate || '');
    if (/^\d{4}-\d{2}-\d{2}$/.test(s)) cleanIncoming.lastActiveDate = s;
  }
  if (incoming.badges !== undefined) cleanIncoming.badges = sanitizeArray(incoming.badges, 100, 40);
  if (incoming.subjects !== undefined) cleanIncoming.subjects = sanitizeArray(incoming.subjects, 50, 20);

  if (Object.keys(cleanIncoming).length === 0) return { ok: false, code: 'no_valid_field' };

  // 查 users doc
  const ur = await db.collection('users').where({ _openid: openid }).limit(1).get();
  const cur = (ur.data && ur.data[0]) || null;
  const curStreak = (cur && cur.streak) || {};

  // M9: 服务端校验 currentStreak 合理性，拒绝超过「上线日 → lastActiveDate」间距的数值。
  // 锚点日期优先用本次上行的 lastActiveDate，缺省回退到云端已存值。
  if (cleanIncoming.currentStreak !== undefined) {
    const anchorDate = cleanIncoming.lastActiveDate ||
      (typeof curStreak.lastActiveDate === 'string' ? curStreak.lastActiveDate : '');
    const bound = maxPlausibleStreak(anchorDate);
    if (bound !== null && cleanIncoming.currentStreak > bound) {
      return { ok: false, code: 'invalid_streak', msg: '打卡天数异常' };
    }
  }

  // 取大并集
  const merged = {};
  for (const k of NUMERIC_FIELDS) {
    const a = Number(curStreak[k]) || 0;
    const b = cleanIncoming[k] !== undefined ? cleanIncoming[k] : a;
    merged[k] = Math.max(a, b);
  }
  // 日期取较新（YYYY-MM-DD 字典序 = 时间顺序）
  const dA = typeof curStreak.lastActiveDate === 'string' ? curStreak.lastActiveDate : '';
  const dB = cleanIncoming.lastActiveDate || '';
  merged.lastActiveDate = (dB > dA) ? dB : dA;
  // badges/subjects 并集
  merged.badges = unionArr(curStreak.badges, cleanIncoming.badges);
  merged.subjects = unionArr(curStreak.subjects, cleanIncoming.subjects);

  const patch = { streak: merged, updatedAt: db.serverDate() };

  if (cur) {
    await db.collection('users').doc(cur._id).update({ data: patch });
  } else {
    // users doc 还没建（quickstart 异常）：走 ensure-user 单一入口建档，
    // 先查 consent_tombstones 恢复 trialEndAt（命中不发新试用），堵「注销→syncStreak
    // 抢先建档刷新 3 天试用」旁路（P1-A）。patch 只含 streak/updatedAt，不覆盖墓碑口径。
    await ensureUser(db, openid, patch);
  }
  return { ok: true, streak: merged };
};
