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

'use strict';

const cloud = require('wx-server-sdk');
cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV });
const db = cloud.database();
const _ = db.command;

const DEFAULT_TTL_DAYS = 30;
const DEFAULT_MAX = 200;

function adminSet() {
  return new Set(String(process.env.ADMIN_OPENIDS || '').split(',').map(s => s.trim()).filter(Boolean));
}

exports.main = async (event = {}) => {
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

  // 拉过期: exportAt < cutoff 且 exportFileID 非空
  const expiredRes = await db.collection('papers')
    .where({ exportAt: _.lt(cutoff), exportFileID: _.neq('') })
    .field({ _id: true, exportFileID: true, exportAt: true })
    .limit(max)
    .get()
    .catch(e => ({ data: [], _err: e && e.message }));

  const expired = expiredRes.data || [];
  let deletedFiles = 0;
  let paperUpdated = 0;

  if (!dryRun && expired.length) {
    // 分批删 cloud file (单次最多 50)
    const fileIds = expired.map(p => p.exportFileID).filter(Boolean);
    for (let i = 0; i < fileIds.length; i += 50) {
      const slice = fileIds.slice(i, i + 50);
      try {
        const r = await cloud.deleteFile({ fileList: slice });
        deletedFiles += (r.fileList || []).filter(x => x.status === 0 || x.code === 'SUCCESS').length;
      } catch (_) { /* 单批失败继续 */ }
    }
    // 把 paper.exportFileID 置空 (留 _id, 用户重组卷时重新生成)
    for (const p of expired) {
      try {
        await db.collection('papers').doc(p._id).update({
          data: { exportFileID: '', exportAt: null, exportCleanedAt: db.serverDate() }
        });
        paperUpdated++;
      } catch (_) { /* 单条失败继续 */ }
    }
  }

  return {
    ok: true,
    ttlDays,
    dryRun,
    scanned: expired.length,
    expired: expired.length,
    deletedFiles,
    paperUpdated,
    cutoffISO: cutoff.toISOString(),
    triggerKind: isCron ? 'cron' : 'admin'
  };
};
