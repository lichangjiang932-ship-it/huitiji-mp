// account-guard.js: 注销中账号写入守卫（云函数共享版本）
//
// 用法（推荐 guardNotDeleting）：
//   const { guardNotDeleting } = require('./_shared/account-guard');
//   const blocked = await guardNotDeleting(db, openid);
//   if (blocked) return blocked;
//
// 低级 API（仍可用，内部 throw）：
//   try { await assertNotDeleting(db, openid); }
//   catch (e) { return { ok:false, code:e.code || 'account_deleting', msg:e.message }; }
//
// 设计：
// - 读 users.deleting + deletingAt，命中则抛 account_deleting
// - TTL 30min：如果 deletingAt 超过 30 分钟（删除流程异常中断），允许重试
//   防永久卡死。30min 兜底假设：deleteAccount 流程（含数据库删除+云存储清理）在弱网下可能超时。
// - 不存在 users 记录视为未注销
// - 任何 DB 异常都按"未注销"处理（fail-open），避免读盘故障导致写入全挂
//   注销标志本身只是软锁，真正硬保障是 deleteAccount 的 collectFileIDs 二轮清理

const DELETING_TTL_MS = 30 * 60 * 1000; // 从10分钟延长到30分钟，考虑弱网和大量数据清理场景

async function assertNotDeleting(db, openid) {
  if (!openid) return;
  let u;
  try {
    u = await db.collection('users')
      .where({ _openid: openid })
      .field({ deleting: true, deletingAt: true })
      .limit(1)
      .get();
  } catch (_) {
    return;
  }
  const d = u && u.data && u.data[0];
  if (!d) return;
  if (d.deleting !== true) return;
  const at = Number(d.deletingAt) || 0;
  if (at && Date.now() - at > DELETING_TTL_MS) return;   // TTL 兜底放行
  const err = new Error('already_deleting');
  err.code = 'already_deleting';
  throw err;
}

// 高阶封装：try/catch 内联在 15+ 云函数中逐字重复，统一为 null | { ok:false, ... }
async function guardNotDeleting(db, openid) {
  try {
    await assertNotDeleting(db, openid);
    return null;
  } catch (e) {
    return { ok: false, code: e.code || 'already_deleting', msg: '账号正在注销中，请稍后重试' };
  }
}

module.exports = { assertNotDeleting, guardNotDeleting, DELETING_TTL_MS };
