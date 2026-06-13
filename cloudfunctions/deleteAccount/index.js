// deleteAccount: 注销账号，级联删除该用户的云端数据 + 云存储图片
const cloud = require('wx-server-sdk');
cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV });
const db = cloud.database();
const _ = db.command;

// 私有段校验：cloud:// 下必须有一段 === openid 且作为目录名出现（后面还有段）。
// openid 全局唯一，故任何含 /<openid>/ 的私有路径都不会撞共享预设资源。
function isOwnedCloudFile(filePath, openid) {
  if (!filePath || !openid || typeof filePath !== 'string') return false;
  if (filePath.indexOf('cloud://') !== 0) return false;
  const m = filePath.match(/^cloud:\/\/[^/]+\/(.+)$/);
  if (!m) return false;
  const parts = m[1].split('/');
  for (let i = 0; i < parts.length - 1; i++) {
    if (parts[i] === openid) return true;
  }
  return false;
}

// 删一个集合的所有 _openid 数据
async function deleteBatch(collectionName, whereCond, maxLoop = 100) {
  let total = 0;
  let guard = 0;
  while (guard++ < maxLoop) {
    const r = await db.collection(collectionName).where(whereCond).limit(1000).get();
    const docs = r.data || [];
    if (!docs.length) break;
    const rm = await db.collection(collectionName).where({ _id: _.in(docs.map(d => d._id)) }).remove();
    total += (rm.stats && rm.stats.removed) || 0;
  }
  return total;
}

// 先把 wrongs 里的 imageFileID 全收集起来再删
async function collectFileIDs(openid) {
  const ids = [];
  let skip = 0;
  while (skip < 100000) {
    const r = await db.collection('wrongs')
      .where({ _openid: openid })
      .field({ imageFileID: true, erasedFileID: true })
      .skip(skip)
      .limit(1000)
      .get();
    const batch = r.data || [];
    if (!batch.length) break;
    batch.forEach(d => {
      if (d.imageFileID) ids.push(d.imageFileID);
      if (d.erasedFileID) ids.push(d.erasedFileID);
    });
    if (batch.length < 1000) break;
    skip += batch.length;
  }
  // papers.exportFileID: generatePaper 上传的试卷 HTML，注销时同步清云存储避免残留
  skip = 0;
  while (skip < 100000) {
    const r = await db.collection('papers')
      .where({ _openid: openid })
      .field({ exportFileID: true })
      .skip(skip)
      .limit(1000)
      .get();
    const batch = r.data || [];
    if (!batch.length) break;
    batch.forEach(d => { if (d.exportFileID) ids.push(d.exportFileID); });
    if (batch.length < 1000) break;
    skip += batch.length;
  }
  // books.coverImage: 用户自传封面图上传到 images/user/<openid>/cover-*（见 cover-presets.js）。
  // 注意只收用户私有段的 cloud:// fileID：预设封面也是 cloud:// 但指向共享 images/ 路径，
  // 误删会连带删掉别的用户在用的预设图；色值/本地路径预设则根本不是 fileID。
  const ownSeg = `/images/user/${openid}/`;
  skip = 0;
  while (skip < 100000) {
    const r = await db.collection('books')
      .where({ _openid: openid })
      .field({ coverImage: true })
      .skip(skip)
      .limit(1000)
      .get();
    const batch = r.data || [];
    if (!batch.length) break;
    batch.forEach(d => {
      const c = d.coverImage;
      if (typeof c === 'string' && c.indexOf('cloud://') === 0 && c.indexOf(ownSeg) !== -1) ids.push(c);
    });
    if (batch.length < 1000) break;
    skip += batch.length;
  }
  // users.avatar: profile-edit 上传到 avatar/<openid>/，注销时同步清云存储。
  // 校验路径含 /<openid>/ 目录段（私有段），临时路径 / 他人路径不收。
  try {
    const ur = await db.collection('users')
      .where({ _openid: openid })
      .field({ avatar: true })
      .limit(1)
      .get();
    const av = ur.data && ur.data[0] && ur.data[0].avatar;
    if (isOwnedCloudFile(av, openid)) ids.push(av);
  } catch (_) {}
  // reports.images: 举报附图上传到 report/<openid>/，先收集再删 reports 记录。
  // reports 集合可能不存在 → try 包裹，不阻断注销主链。
  try {
    skip = 0;
    while (skip < 100000) {
      const r = await db.collection('reports')
        .where({ _openid: openid })
        .field({ images: true })
        .skip(skip)
        .limit(1000)
        .get();
      const batch = r.data || [];
      if (!batch.length) break;
      batch.forEach(d => {
        if (Array.isArray(d.images)) {
          d.images.forEach(c => { if (isOwnedCloudFile(c, openid)) ids.push(c); });
        }
      });
      if (batch.length < 1000) break;
      skip += batch.length;
    }
  } catch (_) {}
  return ids;
}

exports.main = async () => {
  const openid = cloud.getWXContext().OPENID;
  if (!openid) return { ok: false, code: 'unauthenticated', msg: '未登录' };

  // M5: 幂等 + 锁 - 防重复提交 / 并发删除
  // 原子性加锁：只要 deleting !== true 就置 true。updated===0 表示已在删除中。
  try {
    const lock = await db.collection('users')
      .where({ _openid: openid, deleting: _.neq(true) })
      .update({ data: { deleting: true, deletingAt: Date.now(), updatedAt: db.serverDate() } });
    if (lock && lock.stats && lock.stats.updated === 0) {
      // 可能：用户未创建过 doc（全新用户直接点注销），或已在删除中。
      // 用 get 判明：存在且 deleting:true → already_deleting；存在且已被删 → already_deleting；完全不存在 → 继续走删除流程（仅清零正物）。
      const probe = await db.collection('users').where({ _openid: openid }).limit(1).get();
      if (probe.data && probe.data.length) {
        // P0-5: 增加 TTL 兑底——上次删除超过 10min 未完成则释锁重试
        const at = Number(probe.data[0].deletingAt) || 0;
        if (at && Date.now() - at > 10 * 60 * 1000) {
          // 原子重夺锁：只更新 deletingAt 仍等于刚读到旧值的那一行。
          // 并发两路同时判定「已过期」时，只有第一条 update 命中（updated=1），
          // 第二条因 deletingAt 已被改而命中 0 行 → 让出，避免两路同时删除、
          // 对同一 fileID 重复 cloud.deleteFile 浪费配额。
          const reclaim = await db.collection('users')
            .where({ _openid: openid, deletingAt: at })
            .update({ data: { deletingAt: Date.now(), updatedAt: db.serverDate() } });
          if (!reclaim || !reclaim.stats || reclaim.stats.updated === 0) {
            return { ok: false, code: 'already_deleting', msg: 'already_deleting' };
          }
        } else {
          return { ok: false, code: 'already_deleting', msg: 'already_deleting' };
        }
      }
      // 无 user doc：也许是历史没创建。用临时标记 doc 占位
      try {
        await db.collection('users').add({
          data: { _openid: openid, deleting: true, deletingAt: Date.now(), createdAt: db.serverDate() }
        });
      } catch (_) { /* 并发 add 会索引冲突，応该由另一路拿锁 */
        return { ok: false, code: 'already_deleting', msg: 'already_deleting' };
      }
    }
  } catch (e) {
    // P0-5: 锁请求本身出错 → fail-closed。原先"裸跑双删"会让两路并发都进级联删除，
    // 同一 fileID 被 deleteFile 两次，且 deletingAt 永远没标，永远不能用 TTL 释放。
    console.warn('[deleteAccount] lock failed:', e && e.message);
    return { ok: false, code: 'lock_failed', detail: '账号操作冲突，请稍后重试' };
  }

  // P0-A: 三视角 audit——minor 是法定不可逆决策。注销前若 ageGroup='minor'，
  // 落 consent_tombstones 墓碑（只按 _openid 索引），下次 quickstart 重建 users doc
  // 时必须先恢复 minor。否则未成年人可走「注销→重新进入→选 adult→开 AI」绕过 minor 锁。
  // 注：aiConsent 不落墓碑——撤回同意本身是用户权利。
  // 2026-06-12: trialEndAt 同落墓碑——3 天免费试用按 openid 一次性，
  // 防「注销→重新注册→试用重置」无限白嫖（openid 对同一用户恒定）。
  let tombstoneAgeGroup = null;
  let tombstoneTrialEndAt = null;
  try {
    const ur0 = await db.collection('users').where({ _openid: openid }).limit(1).get();
    const cur0 = ur0.data && ur0.data[0];
    if (cur0 && cur0.ageGroup === 'minor') tombstoneAgeGroup = 'minor';
    if (cur0 && cur0.trialEndAt) tombstoneTrialEndAt = cur0.trialEndAt;
  } catch (_) {}

  // 1. 先收集云存储文件（删数据库前必须先拿）
  const fileIDs = await collectFileIDs(openid);

  // 2. 删数据库
  const wrongs = await deleteBatch('wrongs', { _openid: openid });
  const books = await deleteBatch('books', { _openid: openid });
  const papers = await deleteBatch('papers', { _openid: openid });
  const messages = await deleteBatch('messages', { _openid: openid });
  const vipOrders = await deleteBatch('vipOrders', { _openid: openid });
  // P0-A: 三视角 audit 补——配额/限频/审计/反馈集合也按 _openid 清空，
  // 避免注销后 ai_quota / papers_quota / rate_limit 残留把下次重注册的用户
  // 直接顶到上限；error_log / reports 留着是隐私残留。
  // 任一表不存在或为空都不应阻断注销主链，所以单独 try。
  let ai_quota = 0, papers_quota = 0, rate_limit = 0, error_log = 0, reports = 0;
  try { ai_quota = await deleteBatch('ai_quota', { _openid: openid }); } catch (_) {}
  try { papers_quota = await deleteBatch('papers_quota', { _openid: openid }); } catch (_) {}
  try { rate_limit = await deleteBatch('rate_limit', { _openid: openid }); } catch (_) {}
  try { error_log = await deleteBatch('error_log', { _openid: openid }); } catch (_) {}
  try { reports = await deleteBatch('reports', { _openid: openid }); } catch (_) {}

  // 3. 删 users 档案
  const ur = await db.collection('users').where({ _openid: openid }).limit(1).get();
  if (ur.data && ur.data.length) {
    await db.collection('users').doc(ur.data[0]._id).remove();
  }

  // P0-A: 写墓碑（在 users doc 删除后写，保证墓碑不会被误清）。
  // 墓碑 doc 用 _openid 作为查询索引，幂等：再次注销时 set 覆盖。
  // 内容：minor 锁（法定不可逆）+ trialEndAt（试用一次性，防注销重置）。
  if (tombstoneAgeGroup === 'minor' || tombstoneTrialEndAt) {
    try {
      const tombData = { deletedAt: db.serverDate() };
      if (tombstoneAgeGroup === 'minor') tombData.ageGroup = 'minor';
      if (tombstoneTrialEndAt) tombData.trialEndAt = tombstoneTrialEndAt;
      // 先尝试 update；如果不存在 add 一条
      const probe = await db.collection('consent_tombstones').where({ _openid: openid }).limit(1).get();
      if (probe.data && probe.data.length) {
        await db.collection('consent_tombstones').doc(probe.data[0]._id)
          .update({ data: tombData });
      } else {
        await db.collection('consent_tombstones').add({
          data: { _openid: openid, ...tombData }
        });
      }
    } catch (_) { /* 墓碑写失败不阻断注销 */ }
  }

  // 4. 删云存储文件（deleteFile 上限 50/次）
  let storageDeleted = 0;
  for (let i = 0; i < fileIDs.length; i += 50) {
    const slice = fileIDs.slice(i, i + 50);
    try {
      const dr = await cloud.deleteFile({ fileList: slice });
      (dr.fileList || []).forEach(f => { if (f.status === 0) storageDeleted++; });
    } catch (e) { /* 忽略, 不影响主链 */ }
  }

  // P0-5: 二轮兑底——在删资源后再 collectFileIDs，捡起 TTL/account-guard 期间并发写入的漏网。
  let storageDeleted2 = 0;
  // R3 修复：syncStreak 等"正常使用中写 users"的云函数未接 assertNotDeleting，
  // 若其上行落地晚于上面第 3 步删 users，会 upsert 出一条只含 streak 的残留 users doc，
  // 让注销不彻底（家长预期"云端清干净"）且下次同 openid 重进被 quickstart 当老用户。
  // 这里无条件二删 users（此刻账号正注销，任何 users doc 都是迟到残留）；
  // 墓碑在独立集合 consent_tombstones，不受影响。
  try {
    const ur2 = await db.collection('users').where({ _openid: openid }).limit(1).get();
    if (ur2.data && ur2.data.length) {
      await db.collection('users').doc(ur2.data[0]._id).remove();
    }
  } catch (_) {}
  try {
    const fileIDs2 = await collectFileIDs(openid);
    if (fileIDs2.length) {
      try {
        await db.collection('error_log').add({ data: {
          _openid: openid, type: 'deleteAccount_leak', count: fileIDs2.length, at: db.serverDate()
        }});
      } catch (_) {}
      await deleteBatch('wrongs', { _openid: openid });
      await deleteBatch('papers', { _openid: openid });
      for (let i = 0; i < fileIDs2.length; i += 50) {
        try {
          const dr = await cloud.deleteFile({ fileList: fileIDs2.slice(i, i + 50) });
          (dr.fileList || []).forEach(f => { if (f.status === 0) storageDeleted2++; });
        } catch (_) {}
      }
    }
  } catch (_) {}

  return {
    ok: true,
    deleted: {
      wrongs, books, papers, messages, vipOrders,
      ai_quota, papers_quota, rate_limit, error_log, reports,
      storage: storageDeleted, storage2: storageDeleted2
    }
  };
};
