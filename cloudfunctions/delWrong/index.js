// delWrong: 删除一条或多条当前用户自己的错题，并清理对应云存储图片
const cloud = require('wx-server-sdk');
cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV });
const db = cloud.database();
const _ = db.command;
const { isOwnedPathStrict } = require('./_shared/path-guard');
const Log = require('./_shared/log');
const BC = require('./_shared/book-count');

const FILE_FIELDS = ['imageFileID', 'erasedFileID', 'figureFileID', 'answerImageFileID'];

function cleanString(v, max = 80) {
  if (v == null || typeof v === 'object') return '';
  return String(v).slice(0, max);
}

exports.main = async (event) => {
  const openid = cloud.getWXContext().OPENID;
  if (!openid) return { ok: false, code: 'unauthenticated', msg: '未登录' };
  // rate-limit：批量删除 + 云存储清理，2s/5 防狂点（批量删本身是一次调用）
  const RL = require('./_shared/rate-limit');
  if (!await RL.allow(db, 'delWrong:' + openid, 2000, 5)) {
    return { ok: false, code: 'rate_limited', msg: '操作过于频繁' };
  }
  // P0-5: deleting 账号闸门
  const _agBlocked = await require('./_shared/account-guard').guardNotDeleting(db, openid);
  if (_agBlocked) return _agBlocked;
  const list = Array.isArray(event && event.ids)
    ? event.ids.map(x => cleanString(x)).filter(Boolean)
    : (event && event.id ? [cleanString(event.id)].filter(Boolean) : []);

  if (!list.length) return { ok: false, code: 'missing_param', msg: '缺 id/ids' };

  // 先拉取要删除的文档，拿到 imageFileID + bookId(用于后续同步计数) + 实际归属的 ids
  let fileIDs = [];
  const ownedIds = [];                 // 确属本人、将被删除的 wrongId（用于清 papers 悬空引用）
  const bookRemovedCount = new Map();  // bookId -> 本次删除涉及的题数（用于原子计数）
  for (let i = 0; i < list.length; i += 100) {
    const slice = list.slice(i, i + 100);
    const r = await db.collection('wrongs')
      .where({ _id: _.in(slice), _openid: openid })
      .field({ imageFileID: true, bookId: true, erasedFileID: true, figureFileID: true, answerImageFileID: true })
      .get();
    (r.data || []).forEach(d => {
      ownedIds.push(d._id);
      FILE_FIELDS.forEach(k => {
        if (d[k] && isOwnedPathStrict(d[k], openid)) fileIDs.push(d[k]);
      });
      if (d.bookId) bookRemovedCount.set(d.bookId, (bookRemovedCount.get(d.bookId) || 0) + 1);
    });
  }

  // 同一张整页图可拆成多道 wrong。只删除“不再被其它题引用”的文件，避免删一道题把兄弟题图片一起删掉。
  fileIDs = [...new Set(fileIDs)];
  if (fileIDs.length) {
    const deleting = new Set(ownedIds);
    const referenced = new Set();
    try {
      for (let i = 0; i < fileIDs.length; i += 100) {
        const batch = fileIDs.slice(i, i + 100);
        const q = await db.collection('wrongs')
          .where(_.or(FILE_FIELDS.map(k => ({ _openid: openid, [k]: _.in(batch) }))))
          .field({ imageFileID: true, erasedFileID: true, figureFileID: true, answerImageFileID: true })
          .get();
        (q.data || []).forEach(d => {
          if (deleting.has(d._id)) return;
          FILE_FIELDS.forEach(k => { if (batch.includes(d[k])) referenced.add(d[k]); });
        });
      }
      fileIDs = fileIDs.filter(fid => !referenced.has(fid));
    } catch (e) {
      // 归属/引用探测失败时宁可暂不删文件，也不能误删仍被其它错题引用的图片。
      Log.warn('delWrong: shared file reference check failed', e);
      fileIDs = [];
    }
  }

  // 与 delPaper 同口径：先删云文件，失败则保留 wrong 文档作为重试线索，不能丢引用后制造永久孤儿。
  for (let i = 0; i < fileIDs.length; i += 50) {
    const batch = fileIDs.slice(i, i + 50);
    try {
      const dr = await cloud.deleteFile({ fileList: batch });
      const resultList = dr && dr.fileList;
      if (!Array.isArray(resultList) || resultList.length !== batch.length) {
        return { ok: false, code: 'delete_file_failed', msg: '云端图片删除失败，请稍后重试' };
      }
      const failed = resultList.filter(x => !(
        x && (x.status === 0 || x.code === 'SUCCESS' || /not exists|not found|不存在/i.test(x.errMsg || ''))
      ));
      if (failed.length) return { ok: false, code: 'delete_file_failed', msg: '云端图片删除失败，请稍后重试' };
    } catch (e) {
      Log.warn('delWrong: cloud file delete failed', e);
      return { ok: false, code: 'delete_file_failed', msg: '云端图片删除失败，请稍后重试' };
    }
  }

  let removed = 0;
  for (let i = 0; i < list.length; i += 100) {
    const slice = list.slice(i, i + 100);
    const r = await db.collection('wrongs')
      .where({ _id: _.in(slice), _openid: openid })
      .remove();
    removed += (r.stats && r.stats.removed) || 0;
  }

  // P0: 清理 papers.wrongIds 悬空引用。
  // papers.wrongIds 是硬引用，删题后若不清，generatePaper 用 _.in() lookup 会静默丢失被删 id，
  // 用户拿到的 PDF 比组卷时少题，极端情况整卷空白。
  // 用原子 pull + count inc 保证并发安全；标 staleVersion 让 print 页提示重新生成已导出的 PDF。
  // audit4 P1-3: 原串行 for-of 在批量删 50+ 题时会跑 50+ 次 RPC 串行 → 云函数 3s 默认超时下
  // 极易跨秒级返回（主链路成功但清理未跑完）。改并发 chunk：每批 50 个 update 同时发车，
  // RPC round-trip 数从 N 降到 ceil(N/50)，删 100 题降到 2 个 round-trip（~600ms 量级）。
  const PAPERS_CHUNK = 50;
  for (let i = 0; i < ownedIds.length; i += PAPERS_CHUNK) {
    const chunk = ownedIds.slice(i, i + PAPERS_CHUNK);
    await Promise.all(chunk.map(id =>
      db.collection('papers')
        .where({ _openid: openid, wrongIds: id })
        .update({ data: { wrongIds: _.pull(id), count: _.inc(-1), staleVersion: true, updatedAt: db.serverDate() } })
        .catch(() => { /* 单条悬空清理失败不阻断 */ })
    ));
  }

  // 同步受影响本子的 count：原子 inc(-n)，count 不足时回退重算（自愈且不为负）。
  // audit4 P1-4: 必须带 _openid 守门——bookId 来自 wrongs.bookId，若历史脏数据指向他人 book，
  // 不加 _openid 会让攻击者借删自己的题让别人的 book.count 漂移。
  for (const [bookId, n] of bookRemovedCount) {
    // guardNonNegative: count >= n 才 inc(-n)，不满足则由 applyDelta 落 drift 日志 + 重算自愈
    // （原逻辑等价，但异常分支不再被静默吞掉）。
    await BC.applyDelta(db, { bookId, openid, delta: -n, source: 'delWrong', guardNonNegative: true });
  }

  return { ok: true, removed };
};
