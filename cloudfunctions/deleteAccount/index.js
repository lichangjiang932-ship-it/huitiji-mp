// deleteAccount: 注销账号，级联删除该用户的云端数据 + 云存储图片
const cloud = require('wx-server-sdk');
cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV });
const db = cloud.database();
const _ = db.command;
const Log = require('./_shared/log');
const { isOwnedPathStrict } = require('./_shared/path-guard');

const WRONG_FILE_FIELDS = ['imageFileID', 'erasedFileID', 'figureFileID', 'answerImageFileID'];

function isMissingCollectionError(e) {
  return !!(e && (e.errCode === -502005 || /not exists|not found|不存在/i.test(e.message || '')));
}

// 私有段校验：cloud:// 下必须有一段 === openid 且作为目录名出现（后面还有段）。
// openid 全局唯一，故任何含 /<openid>/ 的私有路径都不会撞共享预设资源。
function isOwnedCloudFile(filePath, openid) {
  return isOwnedPathStrict(filePath, openid);
}

// 删一个集合的所有 _openid 数据。
// 2026-07: 跑满 maxLoop 说明还有残留没删完，过去只是 return total 静默截断，
// 调用方无从分辨「删干净了」和「删到一半」，用户以为注销完成、数据其实还在。
// 现在把截断信号带出去（truncated），由 main 汇总成 delete_incomplete 让用户再跑一次。
// 注销本身天然可续跑：每轮都是「查 1000 条 → 删这 1000 条」，重跑就从剩下的继续。
//
// 2026-09: 集合不存在（-502005）视为「本来就没数据」，返回 0 而不是抛错。
// 手工建表的环境（见 DEPLOY.md）不会建 paperAnalyses 等可选集合，而 main 里
// wrongs/books/papers/paperAnalyses/messages/vipOrders 六行是**裸调用**——
// 一旦抛错就绕过 releaseDeleteLock，deleting 锁一直挂着，账号写操作被拦 30 分钟
// （与 main 那段「任一表不存在都不应阻断注销主链」的注释相矛盾）。
async function deleteBatch(collectionName, whereCond, maxLoop = 100) {
  let total = 0;
  let guard = 0;
  let truncated = false;
  while (true) {
    if (guard++ >= maxLoop) { truncated = true; break; }
    let r;
    try {
      r = await db.collection(collectionName).where(whereCond).limit(1000).get();
    } catch (e) {
      if (isMissingCollectionError(e)) {
        Log.warn('deleteAccount: collection missing, skip', collectionName);
        break;
      }
      throw e;
    }
    const docs = r.data || [];
    if (!docs.length) break;
    const rm = await db.collection(collectionName).where({ _id: _.in(docs.map(d => d._id)) }).remove();
    total += (rm.stats && rm.stats.removed) || 0;
  }
  if (truncated) truncatedCollections.push(collectionName);
  return total;
}

// deleteBatch 的截断信号。用模块级数组而非改返回值签名：deleteBatch 的返回值是「删除条数」，
// 十几个调用点都直接把它累加进统计，改成对象要全改一遍且容易漏。
// main 每次入口 resetTruncation()，收尾读 truncatedCollections。
let truncatedCollections = [];
function resetTruncation() {
  truncatedCollections = [];
}

// 先把 wrongs 里的 imageFileID 全收集起来再删
async function collectFileIDs(openid) {
  const ids = [];
  const pushOwned = (fileID) => {
    if (isOwnedCloudFile(fileID, openid)) ids.push(fileID);
  };
  let skip = 0;
  while (skip < 100000) {
    const r = await db.collection('wrongs')
      .where({ _openid: openid })
      .field({ imageFileID: true, erasedFileID: true, figureFileID: true, answerImageFileID: true })
      .skip(skip)
      .limit(1000)
      .get();
    const batch = r.data || [];
    if (!batch.length) break;
    batch.forEach(d => WRONG_FILE_FIELDS.forEach(k => pushOwned(d[k])));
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
    batch.forEach(d => pushOwned(d.exportFileID));
    if (batch.length < 1000) break;
    skip += batch.length;
  }
  // paperAnalyses.fileIDs: 按次付费试卷分析的原始页图。
  try {
    skip = 0;
    while (skip < 100000) {
      const r = await db.collection('paperAnalyses')
        .where({ _openid: openid })
        .field({ fileIDs: true })
        .skip(skip)
        .limit(1000)
        .get();
      const batch = r.data || [];
      if (!batch.length) break;
      batch.forEach(d => {
        if (Array.isArray(d.fileIDs)) d.fileIDs.forEach(pushOwned);
      });
      if (batch.length < 1000) break;
      skip += batch.length;
    }
  } catch (e) {
    if (!isMissingCollectionError(e)) throw e;
    Log.warn('deleteAccount: paperAnalyses collection missing');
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
      if (typeof c === 'string' && c.indexOf(ownSeg) !== -1) pushOwned(c);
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
    pushOwned(av);
  } catch (e) {
    Log.warn('deleteAccount: collect avatar fileID failed', e);
    throw e;
  }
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
          d.images.forEach(pushOwned);
        }
      });
      if (batch.length < 1000) break;
      skip += batch.length;
    }
  } catch (e) {
    if (!isMissingCollectionError(e)) throw e;
    Log.warn('deleteAccount: reports collection missing');
  }
  return [...new Set(ids)];
}

async function deleteCloudFiles(fileIDs) {
  let deleted = 0;
  for (let i = 0; i < fileIDs.length; i += 50) {
    const batch = fileIDs.slice(i, i + 50);
    try {
      const result = await cloud.deleteFile({ fileList: batch });
      const list = result && result.fileList;
      if (!Array.isArray(list) || list.length !== batch.length) {
        return { ok: false, deleted, reason: 'invalid_delete_response' };
      }
      const failed = list.filter(f => !(f && (
        f.status === 0 || f.code === 'SUCCESS' || /not exists|not found|不存在/i.test(f.errMsg || '')
      )));
      deleted += list.length - failed.length;
      if (failed.length) return { ok: false, deleted, reason: 'partial_delete_failed' };
    } catch (e) {
      Log.warn('deleteAccount: cloud storage batch delete failed', e);
      return { ok: false, deleted, reason: 'delete_file_failed' };
    }
  }
  return { ok: true, deleted };
}

async function releaseDeleteLock(openid) {
  try {
    await db.collection('users').where({ _openid: openid, deleting: true })
      .update({ data: { deleting: false, deletingAt: null, updatedAt: db.serverDate() } });
  } catch (e) { Log.warn('deleteAccount: release lock failed', e); }
}

async function deleteLegacyRateLimits(openid) {
  if (typeof db.RegExp !== 'function') return 0;
  const escaped = String(openid).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return deleteBatch('rate_limit', {
    _id: db.RegExp({ regexp: ':' + escaped + ':', options: '' })
  });
}

exports.main = async () => {
  const openid = cloud.getWXContext().OPENID;
  if (!openid) return { ok: false, code: 'unauthenticated', msg: '未登录' };

  // rate-limit：注销是重操作，60s/2 防 retry 风暴（lock 防 concurrent，RL 防 rapid retry）
  const RL = require('./_shared/rate-limit');
  if (!await RL.allow(db, 'deleteAccount:' + openid, 60000, 2)) {
    return { ok: false, code: 'rate_limited', msg: '操作过于频繁' };
  }

  resetTruncation();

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
    Log.warn('[deleteAccount] lock failed:', e && e.message);
    return { ok: false, code: 'lock_failed', detail: '账号操作冲突，请稍后重试' };
  }

  // trialEndAt 落最小化墓碑：3 天免费试用按 openid 一次性，
  // 防「注销→重新注册→试用重置」无限白嫖（openid 对同一用户恒定）。
  let tombstoneTrialEndAt = null;
  try {
    const ur0 = await db.collection('users').where({ _openid: openid }).limit(1).get();
    const cur0 = ur0.data && ur0.data[0];
    if (cur0 && cur0.trialEndAt) tombstoneTrialEndAt = cur0.trialEndAt;
  } catch (e) { Log.warn('deleteAccount: read current user for tombstone failed', e); }

  // 1. 先收集并删除云存储文件。失败时保留数据库引用并释放锁，用户可以安全重试。
  let fileIDs;
  try {
    fileIDs = await collectFileIDs(openid);
  } catch (e) {
    Log.warn('deleteAccount: collect file references failed', e);
    await releaseDeleteLock(openid);
    return { ok: false, code: 'delete_collect_failed', msg: '云端数据读取失败，请稍后重试' };
  }
  const storageResult = await deleteCloudFiles(fileIDs);
  if (!storageResult.ok) {
    await releaseDeleteLock(openid);
    return { ok: false, code: 'delete_file_failed', msg: '云端文件删除失败，请稍后重试' };
  }
  const storageDeleted = storageResult.deleted;

  // 2. 删数据库
  // 六行裸调用是安全的：deleteBatch 内部把「集合不存在」当成「本来就没数据」返回 0
  // （2026-09 修复前它会抛错，而这里没 try —— 手工建表环境下 paperAnalyses 不存在，
  //  于是注销抛错、deleting 锁不释放、账号写操作被拦 30 分钟）。
  const wrongs = await deleteBatch('wrongs', { _openid: openid });
  const books = await deleteBatch('books', { _openid: openid });
  const papers = await deleteBatch('papers', { _openid: openid });
  const paperAnalyses = await deleteBatch('paperAnalyses', { _openid: openid });
  const messages = await deleteBatch('messages', { _openid: openid });
  const vipOrders = await deleteBatch('vipOrders', { _openid: openid });
  // P0-A: 三视角 audit 补——配额/限频/审计/反馈集合也按 _openid 清空，
  // 避免注销后 ai_quota / papers_quota / rate_limit 残留把下次重注册的用户
  // 直接顶到上限；error_log / reports 留着是隐私残留。
  // 这里额外包 try 是防御纵深：deleteBatch 已容忍缺表，但 DB 抖动等其它异常仍不应阻断主链。
  let ai_quota = 0, ai_jobs = 0, papers_quota = 0, rate_limit = 0, error_log = 0, reports = 0;
  try { ai_quota = await deleteBatch('ai_quota', { _openid: openid }); } catch (e) { Log.warn('deleteAccount: ai_quota cleanup failed', e); }
  try { ai_jobs = await deleteBatch('ai_jobs', { _openid: openid }); } catch (e) { Log.warn('deleteAccount: ai_jobs cleanup failed', e); }
  try { papers_quota = await deleteBatch('papers_quota', { _openid: openid }); } catch (e) { Log.warn('deleteAccount: papers_quota cleanup failed', e); }
  try { rate_limit = await deleteBatch('rate_limit', { _openid: openid }); } catch (e) { Log.warn('deleteAccount: rate_limit cleanup failed', e); }
  try { rate_limit += await deleteLegacyRateLimits(openid); } catch (e) { Log.warn('deleteAccount: legacy rate_limit cleanup failed', e); }
  try { error_log = await deleteBatch('error_log', { _openid: openid }); } catch (e) { Log.warn('deleteAccount: error_log cleanup failed', e); }
  try { reports = await deleteBatch('reports', { _openid: openid }); } catch (e) { Log.warn('deleteAccount: reports cleanup failed', e); }

  // 3. 写墓碑 —— 必须在删 users 之前。
  // 原来是「先删 users 再写墓碑」：中间任何一步挂掉(超时/异常)，users 已删而墓碑没落，
  // 用户重新进小程序即视为新用户、3 天试用重置，白嫖无上限。
  // 反过来「先墓碑后删 users」最坏只是墓碑存在而账号还在——下次重试注销幂等覆盖，无副作用。
  // 墓碑 doc 用 _openid 作为查询索引，幂等：再次注销时覆盖。
  // 只保留反滥用所需的 trialEndAt；ageGroup/aiConsent 为遗留字段，注销后不保留。
  if (tombstoneTrialEndAt) {
    try {
      const tombData = { deletedAt: db.serverDate(), trialEndAt: tombstoneTrialEndAt, ageGroup: null };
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
    } catch (e) {
      // 墓碑写失败必须中止：继续删 users 就等于放行试用重置。
      // 锁保持 deleting:true，用户重试即可（10min TTL 也会兜底释锁）。
      Log.warn('deleteAccount: tombstone write failed', e);
      return { ok: false, code: 'delete_incomplete', detail: '注销未完成，请重试' };
    }
  }

  // 4. 删 users 档案（墓碑已就位）
  const ur = await db.collection('users').where({ _openid: openid }).limit(1).get();
  if (ur.data && ur.data.length) {
    await db.collection('users').doc(ur.data[0]._id).remove();
  }

  // 5. 二轮兜底：捡起 account-guard 生效前已经在途、此刻才落库的迟到写入。
  let storageDeleted2 = 0;
  try {
    const fileIDs2 = await collectFileIDs(openid);
    const storageResult2 = await deleteCloudFiles(fileIDs2);
    storageDeleted2 = storageResult2.deleted;
    if (!storageResult2.ok) {
      return { ok: false, code: 'delete_file_failed', msg: '仍有云端文件未删除，请重试注销' };
    }

    for (const collectionName of [
      'wrongs', 'books', 'papers', 'paperAnalyses', 'messages', 'vipOrders',
      'ai_quota', 'ai_jobs', 'papers_quota', 'rate_limit', 'error_log', 'reports'
    ]) {
      try {
        await deleteBatch(collectionName, { _openid: openid });
      } catch (e) {
        // 新环境尚未建可选集合时本来就没有残留可删；其他错误仍必须中止并让用户重试。
        if (!isMissingCollectionError(e)) throw e;
        Log.warn('deleteAccount: optional collection missing: ' + collectionName);
      }
    }
    await deleteLegacyRateLimits(openid);

    // syncStreak 等旧版本请求可能晚到并重新 upsert users；最后无条件再删一次。
    const ur2 = await db.collection('users').where({ _openid: openid }).limit(1).get();
    if (ur2.data && ur2.data.length) {
      await db.collection('users').doc(ur2.data[0]._id).remove();
    }
  } catch (e) {
    Log.warn('deleteAccount: residual cleanup failed', e);
    return { ok: false, code: 'delete_residual_failed', msg: '仍有云端数据未删除，请重试注销' };
  }

  // 任一集合跑满 maxLoop = 还有残留。不谎报成功：返回 delete_incomplete 让前端提示再来一次。
  // 此时 users 与墓碑已处理完毕，重跑只会继续清剩下的业务数据，幂等安全。
  if (truncatedCollections.length) {
    Log.warn('deleteAccount: incomplete, truncated collections', truncatedCollections.join(','));
    return {
      ok: false,
      code: 'delete_incomplete',
      detail: '数据较多，尚未清理完成，请再次点击注销',
      truncated: [...new Set(truncatedCollections)],
      deleted: {
        wrongs, books, papers, paperAnalyses, messages, vipOrders,
        ai_quota, ai_jobs, papers_quota, rate_limit, error_log, reports,
        storage: storageDeleted, storage2: storageDeleted2
      }
    };
  }

  return {
    ok: true,
    deleted: {
      wrongs, books, papers, paperAnalyses, messages, vipOrders,
      ai_quota, ai_jobs, papers_quota, rate_limit, error_log, reports,
      storage: storageDeleted, storage2: storageDeleted2
    }
  };
};
