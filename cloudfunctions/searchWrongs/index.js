// searchWrongs: 关键词搜 title + ocrText + tags + subject, 返回带高亮片段
const cloud = require('wx-server-sdk');
cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV });
const db = cloud.database();
const _ = db.command;

function escapeReg(s) {
  return String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function highlight(text, kw) {
  if (!text || !kw) return text || '';
  const safe = escapeReg(kw);
  const re = new RegExp(safe, 'gi');
  const idx = text.search(re);
  if (idx < 0) return text.slice(0, 60);
  const start = Math.max(0, idx - 20);
  const end = Math.min(text.length, idx + kw.length + 40);
  let s = text.slice(start, end);
  if (start > 0) s = '...' + s;
  if (end < text.length) s = s + '...';
  return s.replace(re, m => `<mark>${m}</mark>`);
}

exports.main = async (event) => {
  const { q = '', page = 1, size = 20, subject, grade } = event;
  const openid = cloud.getWXContext().OPENID;
  const kw = q.trim();
  if (!kw) return { ok: true, list: [], total: 0 };

  const safe = escapeReg(kw);
  const re = db.RegExp({ regexp: safe, options: 'i' });

  const conds = [
    { _openid: openid },
    _.or([
      { title: re },
      { ocrText: re },
      { tags: re },
      { subject: re },
      { aiHint: re }
    ])
  ];
  if (subject) conds.push({ subject });
  if (grade) conds.push({ grade });

  let cursor = db.collection('wrongs').where(_.and(conds));

  const total = (await cursor.count()).total;
  const r = await cursor
    .orderBy('createdAt', 'desc')
    .skip((page - 1) * size)
    .limit(size)
    .get();

  const list = r.data.map(w => ({
    _id: w._id,
    subject: w.subject,
    grade: w.grade,
    bookId: w.bookId,
    createdAt: w.createdAt,
    imageFileID: w.imageFileID,
    practiced: w.practiced,
    snippet: highlight(w.title || w.ocrText || '', kw),
    title: w.title
  }));

  return { ok: true, list, total, page, size };
};
