// questionBank: 共享错题题库 —— 只读查询（list / search）。
//
// 入库不在这里：由 aiAnalyzeWrong 在「AI 答案 vs 用户上传答案」比对一致后，
// 服务端调用 _shared/question-bank.addToBank 写入（避免客户端直灌共享库）。
// 本函数只服务题库浏览页：列表 + 关键词搜索。
const cloud = require('wx-server-sdk');
cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV });
const db = cloud.database();
const _ = db.command;
const RL = require('./_shared/rate-limit');
const QB = require('./_shared/question-bank');
const Log = require('./_shared/log');

const COLL = QB.COLL;
const ANY_SUBJECT = new Set(['', '全部', '全部科目', '科目']);

function escapeReg(s) {
  return String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}
function clean(v, max) {
  if (v == null || typeof v === 'object') return '';
  return String(v).slice(0, max);
}

async function pageQuery(where, page, size) {
  const r = await db.collection(COLL).where(where)
    .orderBy('verifiedCount', 'desc')
    .orderBy('createdAt', 'desc')
    .skip((page - 1) * size)
    .limit(size + 1)
    .get();
  const docs = r.data || [];
  const hasMore = docs.length > size;
  return { list: (hasMore ? docs.slice(0, size) : docs).map(QB.shapeBankDoc), hasMore };
}

async function opList(event) {
  const page = Math.max(1, Math.min(100, parseInt(event.page, 10) || 1));
  const size = Math.max(1, Math.min(50, parseInt(event.size, 10) || 20));
  const subject = clean(event.subject, 40);
  const where = {};
  if (subject && !ANY_SUBJECT.has(subject)) where.subject = subject;
  const { list, hasMore } = await pageQuery(where, page, size);
  return { ok: true, list, hasMore, page, size };
}

async function opSearch(event) {
  const kw = clean(event.q, 50).trim();
  if (!kw) return { ok: true, list: [], hasMore: false };
  if (kw.length < 2) return { ok: false, code: 'keyword_too_short', msg: '请输入至少 2 个字符' };
  const page = Math.max(1, Math.min(100, parseInt(event.page, 10) || 1));
  const size = Math.max(1, Math.min(50, parseInt(event.size, 10) || 20));
  const subject = clean(event.subject, 40);
  const re = db.RegExp({ regexp: escapeReg(kw), options: 'i' });
  const conds = [_.or([{ questionText: re }, { answer: re }, { knowledgePoints: re }, { subject: re }])];
  if (subject && !ANY_SUBJECT.has(subject)) conds.push({ subject });
  const { list, hasMore } = await pageQuery(_.and(conds), page, size);
  return { ok: true, list, hasMore, page, size };
}

exports.main = async (event) => {
  event = event || {};
  const openid = cloud.getWXContext().OPENID;
  if (!openid) return { ok: false, code: 'unauthenticated', msg: '未登录' };
  // 限频（多实例可靠）：10s 内 ≤ 30 次
  if (!await RL.allow(db, 'qbank:' + openid, 10000, 30)) {
    return { ok: false, code: 'rate_limited', msg: '操作过于频繁' };
  }
  const op = event.op || 'list';
  try {
    if (op === 'search') return await opSearch(event);
    if (op === 'list') return await opList(event);
    return { ok: false, code: 'invalid_param', msg: '未知 op' };
  } catch (e) {
    Log.warn('questionBank query failed', e);
    return { ok: false, code: 'db_unavailable', msg: '题库暂时不可用，请稍后重试' };
  }
};
