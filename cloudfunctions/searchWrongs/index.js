// searchWrongs: 关键词搜 title + ocrText + tags + subject, 返回带高亮片段
const cloud = require('wx-server-sdk');
cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV });
const db = cloud.database();
const _ = db.command;

function escapeReg(s) {
  return String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function escHtml(s) {
  return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

function highlight(text, kw) {
  if (!text || !kw) return escHtml(text || '');
  const safe = escapeReg(kw);
  const re = new RegExp(safe, 'gi');
  const idx = text.search(re);
  if (idx < 0) return escHtml(text.slice(0, 60));
  const start = Math.max(0, idx - 20);
  const end = Math.min(text.length, idx + kw.length + 40);
  let snippet = text.slice(start, end);
  if (start > 0) snippet = '...' + snippet;
  if (end < text.length) snippet = snippet + '...';

  // 分段转义：匹配部分加 mark，非匹配部分直接转义，防止 XSS
  const parts = [];
  let lastIndex = 0;
  let m;
  const globalRe = new RegExp(safe, 'gi');
  while ((m = globalRe.exec(snippet)) !== null) {
    parts.push(escHtml(snippet.slice(lastIndex, m.index)));
    parts.push(`<mark>${escHtml(m[0])}</mark>`);
    lastIndex = m.index + m[0].length;
  }
  parts.push(escHtml(snippet.slice(lastIndex)));
  return parts.join('');
}

function normalizeGrade(g) {
  if (!g) return '';
  const s = String(g).replace(/\s+/g, '');
  if (!s || s === '不限年级' || s === '全部' || s === '年级') return '';
  return s.replace(/上学期/g, '上').replace(/下学期/g, '下');
}

exports.main = async (event) => {
  const { q = '', page = 1, size = 20, subject, grade } = event;
  const openid = cloud.getWXContext().OPENID;
  const kw = q.trim();
  if (!kw) return { ok: true, list: [], total: 0 };
  if (kw.length > 50) return { ok: false, msg: '搜索关键词过长' };
  if (page < 1 || page > 100) return { ok: false, msg: '页码超出范围' };
  if (size < 1 || size > 100) return { ok: false, msg: '分页大小超出范围' };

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
  const gradeKey = normalizeGrade(grade);
  if (gradeKey) conds.push({ grade: gradeKey });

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
    gradeBase: w.gradeBase,
    term: w.term,
    bookId: w.bookId,
    createdAt: w.createdAt,
    imageFileID: w.imageFileID,
    practiced: w.practiced,
    snippet: highlight(w.title || w.ocrText || '', kw),
    title: w.title
  }));

  return { ok: true, list, total, page, size };
};
