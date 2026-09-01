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

function cleanString(v, max = 100) {
  if (v == null || typeof v === 'object') return '';
  return String(v).slice(0, max);
}

const { normalizeGrade } = require('./_shared/grade');
const RL = require('./_shared/rate-limit');

// H2 + P1-2: 双层限频
//  1. 内存级 LRU（同 openid 1s ≤1 次，云函数实例复用期间快速短路）
//  2. 云数据库桶限（多实例下兜底，60s 内 ≤60 次）
const _lastSearchAt = new Map();
const SEARCH_RATE_LIMIT_MS = 1000;
const LRU_MAX = 5000;
function checkSearchRateLocal(openid) {
  const now = Date.now();
  const last = _lastSearchAt.get(openid);
  if (last && now - last < SEARCH_RATE_LIMIT_MS) return false;
  _lastSearchAt.set(openid, now);
  if (_lastSearchAt.size > LRU_MAX) {
    const firstKey = _lastSearchAt.keys().next().value;
    _lastSearchAt.delete(firstKey);
  }
  return true;
}

exports.main = async (event) => {
  event = event || {};
  const openid = cloud.getWXContext().OPENID;
  if (!openid) return { ok: false, code: 'unauthenticated', msg: '未登录' };
  // 2026-06-12 全功能 VIP 门禁（新用户 3 天试用）：_shared/vip-gate，VIP_GATE_DISABLED=1 急停
  const vipGate = await require('./_shared/vip-gate').requireVipOrTrial(db, openid);
  if (vipGate) return vipGate;
  if (!checkSearchRateLocal(openid)) return { ok: false, code: 'rate_limited', msg: 'rate_limited' };
  const dbOk = await RL.allow(db, 'searchWrongs:' + openid, 60_000, 60);
  if (!dbOk) return { ok: false, code: 'rate_limited', msg: 'rate_limited' };
  const kw = cleanString(event.q, 50).trim();
  // page 保留仅为兼容老客户端；深分页(skip N)在正则查询上是 O(N) 扫描，
  // 新客户端应传 cursor（上一页最后一条的 createdAt）走游标分页。
  const page = Math.max(1, Math.min(100, parseInt(event.page, 10) || 1));
  const size = Math.max(1, Math.min(100, parseInt(event.size, 10) || 20));
  const cursor = cleanString(event.cursor, 40);
  const subject = cleanString(event.subject, 40);
  const grade = cleanString(event.grade, 40);
  if (!kw) return { ok: true, list: [], hasMore: false };
  // P1-5: kw 太短拒（防全表正则扫描 DoS，与前端默认 minLen 一致）
  if (kw.length < 2) return { ok: false, code: 'keyword_too_short', msg: '请输入至少 2 个字符' };
  if (kw.length > 50) return { ok: false, code: 'invalid_param', msg: '搜索关键词过长' };

  const safe = escapeReg(kw);
  const re = db.RegExp({ regexp: safe, options: 'i' });

  // 正则 OR 走不了索引：每多一个字段就多扫一遍全部候选文档。
  // 收敛到 3 个真正承载关键词的字段（标题 / OCR 题面 / 知识点），
  // 去掉 aiHint（内容与 ocrText 高度重合）、tags（低命中）、subject（已有独立筛选器，
  // 用户想按科目找会用筛选而不是打字）。命中率几乎不变，扫描成本降一半。
  const conds = [
    { _openid: openid },
    _.or([
      { title: re },
      { ocrText: re },
      { knowledgePoints: re }
    ])
  ];
  const ANY_SUBJECT = new Set(['', '全部', '全部科目', '科目']);
  if (subject && !ANY_SUBJECT.has(subject)) conds.push({ subject });
  const gradeKey = normalizeGrade(grade);
  if (gradeKey) conds.push(_.or([{ grade: gradeKey }, { gradeBase: gradeKey }]));

  // 游标分页：有 cursor 就用 createdAt < cursor 定位（走 _openid+createdAt 索引，O(size)），
  // 没有才退回 skip 深分页（老客户端）。两者都取 size+1 推断 hasMore，不额外 count()。
  if (cursor) conds.push({ createdAt: _.lt(cursor) });
  let q = db.collection('wrongs').where(_.and(conds)).orderBy('createdAt', 'desc');
  if (!cursor && page > 1) q = q.skip((page - 1) * size);
  const r = await q.limit(size + 1).get();

  const docs = r.data || [];
  const hasMore = docs.length > size;
  const slice = hasMore ? docs.slice(0, size) : docs;
  // 下一页游标 = 本页最后一条的 createdAt
  const last = slice.length ? slice[slice.length - 1] : null;
  const nextCursor = (hasMore && last && last.createdAt)
    ? (last.createdAt instanceof Date ? last.createdAt.toISOString() : String(last.createdAt))
    : '';

  const list = slice.map(w => {
    const knowledgeText = Array.isArray(w.knowledgePoints) ? w.knowledgePoints.join(' ') : '';
    const tagsText = Array.isArray(w.tags) ? w.tags.join(' ') : '';
    const snippetSource = w.title || w.ocrText || w.aiHint || knowledgeText || tagsText || w.subject || '';
    return {
      _id: w._id,
      subject: w.subject,
      grade: w.grade,
      gradeBase: w.gradeBase,
      term: w.term,
      bookId: w.bookId,
      createdAt: w.createdAt,
      imageFileID: w.imageFileID,
      practiced: w.practiced,
      snippet: highlight(snippetSource, kw),
      title: w.title
    };
  });

  return { ok: true, list, hasMore, page, size, nextCursor };
};
