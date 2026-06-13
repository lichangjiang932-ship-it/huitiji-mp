// common/lib/ensure-user.js · users doc 建档单一入口（防试用墓碑旁路）
//
// 背景：注销时会在 consent_tombstones 落墓碑（trialEndAt + minor 锁），防止
// 「注销→重建账号→刷新 3 天试用」白嫖。任何建 users doc 的地方若绕过墓碑、
// 只写 createdAt，就会让 vip-gate 走「createdAt+3天」估算分支重发试用。
// 故所有建档统一走本函数：doc 不存在时先查墓碑，命中则用墓碑 trialEndAt/ageGroup
// 建档（不发新试用），未命中才发首次 3 天试用（createdAt + TRIAL_MS）。
//
// 注：deleteAccount 注销锁占位 doc（deleting:true）不走本函数——那是删除中的临时
// 标记 doc，刻意不发试用、马上会被二轮兜底删掉，与「用户建档」语义不同。
const { TRIAL_MS } = require('./vip-gate');

// 读墓碑：命中返回 { ageGroup?, trialEndAt? }，未命中或读失败返回 {}。
// 墓碑表可能不存在 / 读失败 → 不阻断建档（返回空，按首次试用处理）。
async function readTombstone(db, openid) {
  try {
    const tomb = await db.collection('consent_tombstones')
      .where({ _openid: openid }).limit(1).get();
    const t = tomb.data && tomb.data[0];
    if (!t) return {};
    const out = {};
    if (t.ageGroup === 'minor') out.ageGroup = 'minor';
    if (t.trialEndAt) out.trialEndAt = new Date(t.trialEndAt);
    return out;
  } catch (_) {
    return {};
  }
}

// 建档单一入口。
//   doc 已存在 → 有 patch 则 update（updatedAt 自动），返回该 doc（created:false）；
//   doc 不存在 → 先查墓碑：命中用墓碑 trialEndAt/ageGroup 建档（不发新试用），
//               未命中按 createdAt + TRIAL_MS 发首次试用。返回新 doc（created:true）。
//
// patch 优先级最高（setProfile 的白名单字段、syncStreak 的 streak 等会覆盖默认值），
// 但 patch 永不含 trialEndAt/vip（调用方白名单已剔除敏感字段），故墓碑/试用口径不可被前端篡改。
async function ensureUser(db, openid, patch) {
  const safePatch = (patch && typeof patch === 'object') ? patch : {};
  const r = await db.collection('users').where({ _openid: openid }).limit(1).get();
  if (r.data && r.data.length) {
    const cur = r.data[0];
    if (Object.keys(safePatch).length) {
      await db.collection('users').doc(cur._id)
        .update({ data: { ...safePatch, updatedAt: db.serverDate() } });
      return { ...cur, ...safePatch, _id: cur._id, created: false };
    }
    return { ...cur, created: false };
  }

  const tomb = await readTombstone(db, openid);
  const base = {
    _openid: openid,
    vip: false,
    vipExpireAt: null,
    // 墓碑有 trialEndAt → 恢复（试用按 openid 一次性，注销不重置）；否则发首次 3 天试用
    trialEndAt: tomb.trialEndAt || new Date(Date.now() + TRIAL_MS),
    createdAt: db.serverDate(),
    updatedAt: db.serverDate(),
    ...safePatch
  };
  // minor 锁恢复：patch 显式带 ageGroup（如 setProfile 用户改 adult）时以 patch 为准。
  if (tomb.ageGroup && !Object.prototype.hasOwnProperty.call(base, 'ageGroup')) {
    base.ageGroup = tomb.ageGroup;
  }

  try {
    const addR = await db.collection('users').add({ data: base });
    return { ...base, _id: addR && addR._id, created: true };
  } catch (e) {
    // 并发建档竞态（另一路已 add，唯一索引冲突）→ 重读返回既有 doc，不重复建档
    const rr = await db.collection('users').where({ _openid: openid }).limit(1).get();
    if (rr.data && rr.data[0]) return { ...rr.data[0], created: false };
    throw e;
  }
}

module.exports = { ensureUser, readTombstone };
