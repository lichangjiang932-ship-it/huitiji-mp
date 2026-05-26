// delPaper: 删除一份组卷, 清云存储 PDF, 释放 papers_quota 槽位
// 入参: { id } 或 { ids: [...] }
// 出参: { ok, removed, freed }
const cloud = require('wx-server-sdk');
cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV });
const db = cloud.database();
const _ = db.command;
const { assertNotDeleting } = require('./_shared/account-guard');

function cleanString(v, max = 80) {
  if (v == null || typeof v === 'object') return '';
  return String(v).slice(0, max);
}

async function logFileDeleteFailure(openid, fileIDs, err) {
  try {
    await db.collection('error_log').add({ data: {
      _openid: openid,
      type: 'delPaper_delete_file_failed',
      fileIDs: (fileIDs || []).join(',').slice(0, 1000),
      msg: String(err && (err.errMsg || err.message) || err).slice(0, 200),
      at: db.serverDate()
    }});
  } catch (_) {}
}

async function deleteExportFiles(openid, fileIDs) {
  for (let i = 0; i < fileIDs.length; i += 50) {
    const slice = fileIDs.slice(i, i + 50);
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

  // 注销中拒写
  try { await assertNotDeleting(db, openid); }
  catch (e) { return { ok: false, code: e.code || 'already_deleting', msg: '账号正在注销中' }; }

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
      const r = await db.collection('papers_quota').doc(papersKey)
        .where({ total: _.gt(0) })
        .update({ data: { total: _.inc(-removed), updatedAt: db.serverDate() } });
      if (r && r.stats && r.stats.updated > 0) freed = removed;
    } catch (e) {
      // 配额释放失败不阻断, papers 已经删了
      try {
        await db.collection('error_log').add({ data: {
          _openid: openid,
          type: 'delPaper_quota_refund_failed',
          msg: String(e && (e.errMsg || e.message) || e).slice(0, 200),
          at: db.serverDate()
        }});
      } catch (_) {}
    }
  }

  return { ok: true, removed, freed };
};
