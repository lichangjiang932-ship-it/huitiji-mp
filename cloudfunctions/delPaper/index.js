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

  // 2. 删 papers 文档 (只删属于本 openid 的, 防越权)
  let removed = 0;
  for (let i = 0; i < list.length; i += 100) {
    const slice = list.slice(i, i + 100);
    const r = await db.collection('papers')
      .where({ _id: _.in(slice), _openid: openid })
      .remove();
    removed += (r.stats && r.stats.removed) || 0;
  }

  // 3. 异步清云存储 PDF (失败不阻断)
  if (fileIDs.length) {
    for (let i = 0; i < fileIDs.length; i += 50) {
      try {
        await cloud.deleteFile({ fileList: fileIDs.slice(i, i + 50) });
      } catch (e) { /* 忽略, 孤儿可后续 cleanupExpiredExports */ }
    }
  }

  // 4. 释放 papers_quota 槽位 (跟 composeAndSave 配对)
  // 用按当月计数: papersKey = openid_YYYY-MM
  let freed = 0;
  if (removed > 0) {
    const ym = new Date().toISOString().slice(0, 7);
    const papersKey = `${openid}_${ym}`;
    try {
      await db.collection('papers_quota').doc(papersKey)
        .where({ count: _.gt(0) })
        .update({ data: { count: _.inc(-removed), updatedAt: db.serverDate() } });
      freed = removed;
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
