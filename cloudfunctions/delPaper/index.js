// delPaper: 删除一份组卷, 清云存储 PDF, 释放 papers_quota 槽位
// 入参: { id } 或 { ids: [...] }
// 出参: { ok, removed, freed }
const cloud = require('wx-server-sdk');
cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV });
const db = cloud.database();
const _ = db.command;
const { guardNotDeleting } = require('./_shared/account-guard');
const { isOwnedPathStrict } = require('./_shared/path-guard');
const Log = require('./_shared/log');
const EL = require('./_shared/error-log');

function cleanString(v, max = 80) {
  if (v == null || typeof v === 'object') return '';
  return String(v).slice(0, max);
}

async function logFileDeleteFailure(openid, fileIDs, err) {
  // fileIDs 含 openid 路径段，交给 EL.write 统一脱敏 + 打 TTL
  const ok = await EL.write(db, {
    openid,
    type: 'delPaper_delete_file_failed',
    error: err,
    extra: { fileIDs: (fileIDs || []).join(',').slice(0, 1000) }
  });
  if (!ok) Log.warn('delPaper: error_log write failed');
}

async function deleteExportFiles(openid, fileIDs) {
  // exportFileID 存在 papers 文档里，而 papers 客户端可直写：删除前必须校验归属，
  // 防止伪造的他人 fileID（如 wrongs/<受害者>/x.jpg）被交给高权限 deleteFile。
  // 校验不过的跳过并落 error_log；paper 文档随后仍会删（那是用户自己的数据）。
  const owned = fileIDs.filter(id => isOwnedPathStrict(id, openid));
  if (owned.length < fileIDs.length) {
    await EL.write(db, {
      openid,
      type: 'delPaper_foreign_fileid_skipped',
      error: new Error('exportFileID 归属校验未通过，已跳过云存储删除'),
      extra: { count: fileIDs.length - owned.length }
    });
  }
  if (!owned.length) return { ok: true };
  for (let i = 0; i < owned.length; i += 50) {
    const slice = owned.slice(i, i + 50);
    try {
      const r = await cloud.deleteFile({ fileList: slice });
      const failed = (r.fileList || []).filter(x =>
        !(x.status === 0 || x.code === 'SUCCESS')
      );
      if (failed.length) {
        await logFileDeleteFailure(openid, failed.map(x => x.fileID || x.fileid || '').filter(Boolean), failed[0]);
        return { ok: false, code: 'delete_file_failed', msg: '云端 PDF 删除失败，请稍后重试' };
      }
    } catch (e) {
      await logFileDeleteFailure(openid, slice, e);
      return { ok: false, code: 'delete_file_failed', msg: '云端 PDF 删除失败，请稍后重试' };
    }
  }
  return { ok: true };
}

exports.main = async (event) => {
  const openid = cloud.getWXContext().OPENID;
  if (!openid) return { ok: false, code: 'unauthenticated', msg: '未登录' };

  // rate-limit：删试卷 + 清云存储 PDF，2s/3 防狂点
  const RL = require('./_shared/rate-limit');
  if (!await RL.allow(db, 'delPaper:' + openid, 2000, 3)) {
    return { ok: false, code: 'rate_limited', msg: '操作过于频繁' };
  }

  // 注销中拒写
  const _agBlocked = await guardNotDeleting(db, openid);
  if (_agBlocked) return _agBlocked;

  const list = Array.isArray(event && event.ids)
    ? event.ids.map(x => cleanString(x)).filter(Boolean)
    : (event && event.id ? [cleanString(event.id)].filter(Boolean) : []);

  if (!list.length) return { ok: false, code: 'missing_param', msg: '缺 id/ids' };

  // 1. 拉要删的 papers, 拿到 exportFileID 用于清云存储
  const fileIDs = [];
  for (let i = 0; i < list.length; i += 100) {
    const slice = list.slice(i, i + 100);
    const r = await db.collection('papers')
      .where({ _id: _.in(slice), _openid: openid })
      .field({ exportFileID: true })
      .get();
    (r.data || []).forEach(d => {
      if (d.exportFileID) fileIDs.push(d.exportFileID);
    });
  }

  // 2. 先删云存储 PDF。失败时保留 paper.exportFileID，避免丢失后续重试线索。
  if (fileIDs.length) {
    const delRes = await deleteExportFiles(openid, fileIDs);
    if (!delRes.ok) return delRes;
  }

  // 3. 删 papers 文档 (只删属于本 openid 的, 防越权)
  let removed = 0;
  for (let i = 0; i < list.length; i += 100) {
    const slice = list.slice(i, i + 100);
    const r = await db.collection('papers')
      .where({ _id: _.in(slice), _openid: openid })
      .remove();
    removed += (r.stats && r.stats.removed) || 0;
  }

  // 4. 释放 papers_quota 槽位 (跟 composeAndSave 配对)
  // composeAndSave 使用 papers:${openid} + total，这里必须改同一份账。
  let freed = 0;
  if (removed > 0) {
    const papersKey = `papers:${openid}`;
    try {
      // 2026-09：由 `.doc(papersKey).where(...)` 改为官方支持的 collection.where({_id, ...})。
      // 原链式形态在 DocumentReference 上不存在（where 在 Query 上），异常被下面 catch 吞成
      // 一条 error_log → 配额槽位静默不释放（越删越占额）。条件语义不变。
      const r = await db.collection('papers_quota')
        // P0-A: 原写法 _.gt(0) 在 total=1、removed=3 这类「实际删 3 但 quota 只剩 1」
        // 时仍命中，把 total 从 1 inc -3 到 -2，下次 composeAndSave 看到 total<500
        // 允许新建，相当于「越扣越下溢」。改 _.gte(removed) 保证余额不足时
        // 不扣，让下次重 sync 修正，宁可漏退也不要下溢。
        .where({ _id: papersKey, total: _.gte(removed) })
        .update({ data: { total: _.inc(-removed), updatedAt: db.serverDate() } });
      if (r && r.stats && r.stats.updated > 0) freed = removed;
    } catch (e) {
      // 配额释放失败不阻断, papers 已经删了
      await EL.write(db, { openid, type: 'delPaper_quota_refund_failed', error: e });
    }
  }

  return { ok: true, removed, freed };
};
