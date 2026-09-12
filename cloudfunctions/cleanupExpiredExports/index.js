// cleanupExpiredExports: 清理 papers.exportFileID 超 TTL 的导出文件
// 入参: { ttlDays?: number, dryRun?: boolean, max?: number }
//   ttlDays:  默认 30, 表示 exportAt 早于 now-ttlDays 的记录会被清
//   dryRun:   true=只统计, 不删除
//   max:      单次最多处理多少条 (默认 200)
// 出参: { ok, scanned, expired, deletedFiles, paperUpdated, dryRun, ttlDays }
//
// 触发方式 (二选一):
//   1) 微信公众平台 → 云开发 → 云函数 → 触发器 → cron (例: 0 0 4 * * * 每天凌晨 4 点跑)
//   2) 管理后台手动调用: wx.cloud.callFunction({ name: 'cleanupExpiredExports', data: { dryRun: true } })
//
// 安全:
//   - 仅 ADMIN_OPENIDS 可手动调用; cron 触发不带 openid 走 system 路径
//   - dryRun 默认推荐先跑一遍, 看 expired 数量再放真删
//   - 永远不动 wrongs / 用户上传图 / 头像; 只动 papers.exportFileID 指向的导出 HTML
//
// 附带任务 (2026-07): ai_jobs 配额退款清扫。
//   既处理 solving 后进程被杀/超时的任务，也处理异步工作函数从未启动且已过期的 ready 任务；
//   先条件抢占任务，再按 jobId 幂等退款，退款成功后才允许删除过期记录。

'use strict';

const cloud = require('wx-server-sdk');
cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV });
const db = cloud.database();
const _ = db.command;
const Log = require('./_shared/log');
const { cnDayKey } = require('./_shared/day-key');
const { isOwnedPathStrict } = require('./_shared/path-guard');

const DEFAULT_TTL_DAYS = 30;
const DEFAULT_MAX = 200;
// solving 超过这个分钟数仍未更新 = 卡死。取 15 分钟：同步链路预算 60s，
// 留足重试余量后仍卡住的必然是进程挂了，不会误伤正在跑的任务。
const SOLVING_STUCK_MIN = 15;

// 卡死 job 的幂等退款。占位 doc `refund:<refundKey||jobId>` 与 aiAnalyzeWrong 各退款路径同键：
// 2026-09 统一——同步链路扣费时生成的 refundKey 会写进 job（job.refundKey），
// 超时退款/清扫/取消全部用同一个键，杜绝「同一笔扣费按 sync 键和 jobId 键各退一次」。
// 旧 job（无 refundKey 字段）回退 jobId，行为与原来一致。
// 返回 { refunded, alreadyRefunded, failed }。
async function refundStuckJob(job, reason = 'stuck_solving') {
  const openid = job && job._openid;
  if (!openid) return { failed: 1 };
  const date = /^\d{4}-\d{2}-\d{2}$/.test(String(job.quotaDate || ''))
    ? String(job.quotaDate)
    : cnDayKey(); // 回退口径与扣费一致（北京时间业务日）
  const quotaKey = `${openid}_${date}`;
  try {
    try {
      await db.collection('quota_refunds').add({ data: {
        _id: `refund:${job.refundKey || job._id}`,
        _openid: openid,
        quotaKey,
        reason,
        at: db.serverDate(),
        exp: Date.now() + 7 * 86400 * 1000
      }});
    } catch (dupErr) {
      // 2026-09 审计：与 common/lib/quota-refund.js 同口径——只有唯一键冲突才算「已退过」，
      // 其他错误（DB 抖动）按 failed 返回，下一轮 cron 会带同一占位键重试。
      if (/already exist|duplicate|E11000|冲突/i.test(String((dupErr && dupErr.message) || dupErr || ''))) {
        return { alreadyRefunded: 1 };
      }
      Log.warn('cleanup: refund placeholder add failed (will retry next run)', job._id, dupErr);
      return { failed: 1 };
    }
    // 2026-09：与 quota-refund.js 同款修正 —— 原先 `.doc(quotaKey).where(...)` 的链式形态
    // 在 DocumentReference 上不存在（where 在 Query 上），异常被 catch 吞掉会让
    // **卡死任务的退款静默失效**。改为官方支持的 `collection.where({ _id, ...条件 })`。
    await db.collection('ai_quota')
      .where({ _id: quotaKey, count: _.gt(0) })
      .update({ data: { count: _.inc(-1), updatedAt: db.serverDate() } })
      .catch(() => {});
    return { refunded: 1 };
  } catch (e) {
    Log.warn('cleanup: stuck job refund failed', job._id, e);
    return { failed: 1 };
  }
}

// 必须先抢占任务状态再退款，否则任务可能在查询后完成，形成“结果已消费但额度又退回”的竞态。
async function claimAndRefundJob(job, claimWhere, reason, errorCode, errorMsg) {
  const original = {
    status: job.status,
    workerState: job.workerState || '',
    errorCode: job.errorCode || '',
    errorMsg: job.errorMsg || '',
    updatedAt: job.updatedAt
  };
  let claimed;
  try {
    claimed = await db.collection('ai_jobs')
      .where(claimWhere)
      .update({ data: {
        status: 'failed', quotaState: 'refunded', workerState: 'cleanup_refund',
        // 批次3竞态修复：与 aiAnalyzeWrong 同步超时抢占同口径打标。
        // 防「清扫已退款、后台 _callVisionAndSave 仍把 job 写成 vision_ready 可消费」的残留窗口
        // （虽然写入条件 status='vision_running' 已失配，refundedAt 提供第二道审计/拦截依据）。
        refundedAt: db.serverDate(),
        errorCode, errorMsg, updatedAt: db.serverDate()
      }});
  } catch (e) {
    Log.warn('cleanup: job claim failed', job._id, e);
    return { failed: 1 };
  }
  if (!claimed.stats || !claimed.stats.updated) return { skipped: 1 };

  const refunded = await refundStuckJob(job, reason);
  if (!refunded.failed) return refunded;

  // 退款基础设施失败时恢复原状态，保留任务供下次清扫重试。
  await db.collection('ai_jobs')
    .where({
      _id: job._id, status: 'failed', quotaState: 'refunded',
      workerState: 'cleanup_refund'
    })
    .update({ data: {
      status: original.status, quotaState: 'charged', workerState: original.workerState,
      errorCode: original.errorCode, errorMsg: original.errorMsg,
      updatedAt: original.updatedAt || db.serverDate()
    }}).catch(() => {});
  return refunded;
}

// 扫 + 退 + 标记。只处理 quotaState:'charged' 的卡死 job（其余状态要么没扣、要么已退）。
// 2026-09：两段式链路扣费后即建 vision_running 占位 job（进程被杀会停在这个状态），
// 与 solving 同样纳入卡死清扫，否则占位 job 的额度要等 30min 过期才退。
async function sweepStuckSolvingJobs(max) {
  const cutoff = new Date(Date.now() - SOLVING_STUCK_MIN * 60 * 1000);
  let scanned = 0, refunded = 0, alreadyRefunded = 0, failed = 0;
  let rows = [];
  try {
    rows = await queryExpired(
      'ai_jobs',
      { status: _.in(['solving', 'vision_running']), quotaState: 'charged', updatedAt: _.lt(cutoff) },
      { _id: true, _openid: true, quotaDate: true, refundKey: true, updatedAt: true },
      max
    );
  } catch (e) {
    Log.warn('cleanup: stuck ai_jobs query failed', e);
    return { scanned: 0, refunded: 0, alreadyRefunded: 0, failed: 1 };
  }
  scanned = rows.length;
  for (const job of rows) {
    const r = await claimAndRefundJob(
      job,
      { _id: job._id, status: _.in(['solving', 'vision_running']), quotaState: 'charged', updatedAt: _.lt(cutoff) },
      'stuck_solving',
      'ai_job_failed',
      'solving 超时，已退回额度'
    );
    refunded += r.refunded || 0;
    alreadyRefunded += r.alreadyRefunded || 0;
    failed += r.failed || 0;
  }
  return { scanned, refunded, alreadyRefunded, failed };
}

async function sweepExpiredChargedJobs(rows, now) {
  const safeRows = [];
  let scanned = 0, refunded = 0, alreadyRefunded = 0, failed = 0, skipped = 0;
  for (const job of rows) {
    if (job.quotaState !== 'charged') {
      safeRows.push(job);
      continue;
    }
    scanned++;
    const r = await claimAndRefundJob(
      job,
      { _id: job._id, status: job.status, quotaState: 'charged', expiresAt: _.lt(now) },
      'expired_ai_job',
      'ai_job_expired',
      '题面任务已过期，已退回额度'
    );
    refunded += r.refunded || 0;
    alreadyRefunded += r.alreadyRefunded || 0;
    failed += r.failed || 0;
    skipped += r.skipped || 0;
    if (r.refunded || r.alreadyRefunded) safeRows.push(job);
  }
  return { safeRows, scanned, refunded, alreadyRefunded, failed, skipped };
}

function fileDeleteState(item) {
  if (!item || typeof item !== 'object') return 'failed';
  if (item.status === 0 || item.code === 'SUCCESS') return 'deleted';
  const message = String(item.errMsg || item.message || item.code || '');
  if (/not[ _-]?found|does not exist|不存在|已删除/i.test(message)) return 'missing';
  return 'failed';
}

async function queryExpired(collection, where, fields, max) {
  const result = await db.collection(collection)
    .where(where)
    .field(fields)
    .limit(max)
    .get();
  return result.data || [];
}

async function removeExpiredRows(collection, rows, expireField, cutoff) {
  let removed = 0;
  let failed = 0;
  for (let i = 0; i < rows.length; i += 100) {
    const ids = rows.slice(i, i + 100).map(row => row._id).filter(Boolean);
    if (!ids.length) continue;
    try {
      const result = await db.collection(collection)
        .where({ _id: _.in(ids), [expireField]: _.lt(cutoff) })
        .remove();
      removed += (result && result.stats && result.stats.removed) || 0;
    } catch (e) {
      failed += ids.length;
      Log.warn(`cleanup: ${collection} remove failed`, e);
    }
  }
  return { removed, failed };
}

function adminSet() {
  return new Set(String(process.env.ADMIN_OPENIDS || '').split(',').map(s => s.trim()).filter(Boolean));
}

exports.main = async (event = {}) => {
  event = event || {};
  const ctx = cloud.getWXContext();
  const openid = ctx.OPENID || '';
  const isCron = !openid; // cron 触发时无 openid
  const isAdmin = openid && adminSet().has(openid);

  if (!isCron && !isAdmin) {
    return { ok: false, code: 'permission_denied', msg: '仅管理员或 cron 可调用' };
  }

  const ttlDays = Number.isFinite(event.ttlDays) && event.ttlDays > 0 ? Math.min(event.ttlDays, 365) : DEFAULT_TTL_DAYS;
  const max = Number.isFinite(event.max) && event.max > 0 ? Math.min(event.max, 1000) : DEFAULT_MAX;
  const dryRun = event.dryRun === true;

  const cutoff = new Date(Date.now() - ttlDays * 86400 * 1000);

  // papers 使用业务 TTL；ai_jobs/rate_limit 使用各自的明确过期字段。
  let expired = [];
  let expiredJobs = [];
  let expiredRateLimits = [];
  const queryFailures = [];
  try {
    expired = await queryExpired(
      'papers',
      { exportAt: _.lt(cutoff), exportFileID: _.neq('') },
      { _id: true, _openid: true, exportFileID: true, exportAt: true },
      max
    );
  } catch (e) {
    queryFailures.push('papers');
    Log.warn('cleanup: papers query failed', e);
  }
  const now = new Date();
  try {
    expiredJobs = await queryExpired(
      'ai_jobs',
      { expiresAt: _.lt(now) },
      {
        _id: true, _openid: true, status: true, quotaState: true,
        quotaDate: true, refundKey: true, workerState: true, errorCode: true, errorMsg: true,
        updatedAt: true, expiresAt: true
      },
      max
    );
  } catch (e) {
    queryFailures.push('ai_jobs');
    Log.warn('cleanup: ai_jobs query failed', e);
  }
  try {
    expiredRateLimits = await queryExpired(
      'rate_limit',
      { exp: _.lt(Date.now()) },
      { _id: true, exp: true },
      max
    );
  } catch (e) {
    queryFailures.push('rate_limit');
    Log.warn('cleanup: rate_limit query failed', e);
  }
  // error_log / quota_refunds 的 TTL：两者写入时都带 exp（见 _shared/error-log 与 refundQuota），
  // 过期即删。error_log 过去只涨不落，是隐私残留 + 存储成本双重问题。
  let expiredErrorLogs = [];
  let expiredRefunds = [];
  try {
    expiredErrorLogs = await queryExpired(
      'error_log', { exp: _.lt(Date.now()) }, { _id: true, exp: true }, max
    );
  } catch (e) {
    queryFailures.push('error_log');
    Log.warn('cleanup: error_log query failed', e);
  }
  try {
    expiredRefunds = await queryExpired(
      'quota_refunds', { exp: _.lt(Date.now()) }, { _id: true, exp: true }, max
    );
  } catch (e) {
    queryFailures.push('quota_refunds');
    Log.warn('cleanup: quota_refunds query failed', e);
  }

  let deletedFiles = 0;
  let alreadyMissingFiles = 0;
  let failedFiles = 0;
  let paperUpdated = 0;
  let paperSkipped = 0;
  let paperUpdateFailed = 0;
  let aiJobsDeleted = 0;
  let aiJobsDeleteFailed = 0;
  let rateLimitsDeleted = 0;
  let rateLimitsDeleteFailed = 0;
  let errorLogsDeleted = 0;
  let errorLogsDeleteFailed = 0;
  let refundsDeleted = 0;
  let refundsDeleteFailed = 0;

  if (!dryRun && expired.length) {
    // 分批删 cloud file (单次最多 50)。
    // 2026-09 安全口径：exportFileID 在 papers 客户端可直写，cron 删除前必须校验归属，
    // 防止过期清扫把伪造的他人 fileID 交给高权限 deleteFile；校验不过的保留引用不动。
    const refsByFileId = new Map();
    for (const p of expired) {
      if (!p.exportFileID) continue;
      if (!refsByFileId.has(p.exportFileID)) refsByFileId.set(p.exportFileID, []);
      refsByFileId.get(p.exportFileID).push(p);
    }
    const fileIds = [...refsByFileId.keys()].filter(fileID =>
      refsByFileId.get(fileID).every(p => p._openid && isOwnedPathStrict(fileID, p._openid))
    );
    const clearable = new Set();
    for (let i = 0; i < fileIds.length; i += 50) {
      const slice = fileIds.slice(i, i + 50);
      try {
        const r = await cloud.deleteFile({ fileList: slice });
        const responseById = new Map();
        (r.fileList || []).forEach(item => {
          const fileID = item && (item.fileID || item.fileId);
          if (fileID) responseById.set(fileID, item);
        });
        slice.forEach(fileID => {
          const state = fileDeleteState(responseById.get(fileID));
          if (state === 'deleted') {
            deletedFiles++;
            clearable.add(fileID);
          } else if (state === 'missing') {
            alreadyMissingFiles++;
            clearable.add(fileID);
          } else {
            failedFiles++;
          }
        });
      } catch (e) {
        failedFiles += slice.length;
        Log.warn('cleanup: cloud file batch delete failed', e);
      }
    }
    // 只清明确已删/已不存在的引用；并带旧 fileID + cutoff 条件，避免覆盖并发生成的新导出。
    for (const p of expired.filter(item => clearable.has(item.exportFileID))) {
      try {
        const result = await db.collection('papers')
          .where({ _id: p._id, exportFileID: p.exportFileID, exportAt: _.lt(cutoff) })
          .update({ data: { exportFileID: '', exportAt: null, exportCleanedAt: db.serverDate() } });
        const updated = (result && result.stats && result.stats.updated) || 0;
        if (updated) paperUpdated += updated;
        else paperSkipped++;
      } catch (e) {
        paperUpdateFailed++;
        Log.warn('cleanup: paper reference update failed', e);
      }
    }
  }

  let stuck = { scanned: 0, refunded: 0, alreadyRefunded: 0, failed: 0 };
  let expiredCharged = {
    safeRows: expiredJobs, scanned: 0, refunded: 0, alreadyRefunded: 0, failed: 0, skipped: 0
  };
  if (!dryRun) {
    // 过期的 ready/solving 任务也可能仍扣着额度；先抢占并退款，成功后才允许删除。
    expiredCharged = await sweepExpiredChargedJobs(expiredJobs, now);
    stuck = await sweepStuckSolvingJobs(max);
    const jobsResult = await removeExpiredRows('ai_jobs', expiredCharged.safeRows, 'expiresAt', now);
    aiJobsDeleted = jobsResult.removed;
    aiJobsDeleteFailed = jobsResult.failed;
    const rateResult = await removeExpiredRows('rate_limit', expiredRateLimits, 'exp', Date.now());
    rateLimitsDeleted = rateResult.removed;
    rateLimitsDeleteFailed = rateResult.failed;
    const elResult = await removeExpiredRows('error_log', expiredErrorLogs, 'exp', Date.now());
    errorLogsDeleted = elResult.removed;
    errorLogsDeleteFailed = elResult.failed;
    const refundResult = await removeExpiredRows('quota_refunds', expiredRefunds, 'exp', Date.now());
    refundsDeleted = refundResult.removed;
    refundsDeleteFailed = refundResult.failed;
  }

  const failureCount = queryFailures.length + failedFiles + paperUpdateFailed
    + aiJobsDeleteFailed + rateLimitsDeleteFailed + stuck.failed + expiredCharged.failed
    + errorLogsDeleteFailed + refundsDeleteFailed;
  const progressCount = deletedFiles + alreadyMissingFiles + paperUpdated
    + aiJobsDeleted + rateLimitsDeleted + errorLogsDeleted + refundsDeleted
    + stuck.refunded + expiredCharged.refunded;

  return {
    ok: failureCount === 0,
    code: failureCount ? 'cleanup_partial' : undefined,
    partial: failureCount > 0 && progressCount > 0,
    ttlDays,
    dryRun,
    scanned: expired.length,
    expired: expired.length,
    deletedFiles,
    alreadyMissingFiles,
    failedFiles,
    paperUpdated,
    paperSkipped,
    paperUpdateFailed,
    aiJobsExpired: expiredJobs.length,
    aiJobsDeleted,
    aiJobsDeleteFailed,
    stuckJobsScanned: stuck.scanned,
    stuckJobsRefunded: stuck.refunded,
    stuckJobsAlreadyRefunded: stuck.alreadyRefunded,
    stuckJobsFailed: stuck.failed,
    expiredChargedJobsScanned: expiredCharged.scanned,
    expiredChargedJobsRefunded: expiredCharged.refunded,
    expiredChargedJobsAlreadyRefunded: expiredCharged.alreadyRefunded,
    expiredChargedJobsSkipped: expiredCharged.skipped,
    expiredChargedJobsFailed: expiredCharged.failed,
    errorLogsExpired: expiredErrorLogs.length,
    errorLogsDeleted,
    errorLogsDeleteFailed,
    refundsExpired: expiredRefunds.length,
    refundsDeleted,
    refundsDeleteFailed,
    rateLimitsExpired: expiredRateLimits.length,
    rateLimitsDeleted,
    rateLimitsDeleteFailed,
    queryFailures,
    cutoffISO: cutoff.toISOString(),
    triggerKind: isCron ? 'cron' : 'admin'
  };
};

exports._test = {
  fileDeleteState, sweepStuckSolvingJobs, sweepExpiredChargedJobs,
  claimAndRefundJob, refundStuckJob, SOLVING_STUCK_MIN
};
