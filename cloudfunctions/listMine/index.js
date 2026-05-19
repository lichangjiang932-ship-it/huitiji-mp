// 聚合统计 + 最近列表，给文档页和首页用
const cloud = require('wx-server-sdk');
cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV });
const db = cloud.database();
const _ = db.command;

const GRADE_ALIAS = { '初一': '七年级', '初二': '八年级', '初三': '九年级' };
function normalizeGrade(g) {
  if (!g) return '';
  let s = String(g).replace(/\s+/g, '');
  if (!s || s === '不限年级' || s === '全部' || s === '年级') return '';
  s = s.replace(/上学期/g, '上').replace(/下学期/g, '下');
  for (const k of Object.keys(GRADE_ALIAS)) {
    if (s.startsWith(k)) { s = GRADE_ALIAS[k] + s.slice(k.length); break; }
  }
  return s;
}
function gradeStem(g) { return normalizeGrade(g).replace(/[上下]$/, ''); }

exports.main = async (event = {}) => {
  const openid = cloud.getWXContext().OPENID;
  if (!openid) {
    return { stats: { wrong: 0, paper: 0, book: 0, accuracy: 0, practiced: 0 } };
  }
  const gradeKey = normalizeGrade(event.grade);
  const baseWhere = { _openid: openid };
  const where = gradeKey
    ? _.and([baseWhere, _.or([{ grade: gradeKey }, { gradeBase: gradeKey }])])
    : baseWhere;

  let wrongTotal = 0, paperTotal = 0, bookTotal = 0;
  let practiced = 0, correct = 0;

  try {
    const r = await db.collection('wrongs').where(where).count();
    wrongTotal = r.total || 0;
  } catch (e) {}
  try {
    const r = await db.collection('papers').where(where).count();
    paperTotal = r.total || 0;
  } catch (e) {}
  try {
    const r = await db.collection('books').where(where).count();
    bookTotal = r.total || 0;
  } catch (e) {}

  // 算正确率: 优先走 aggregate.match.group，避免全表拉取被 10k 截断
  try {
    const $ = db.command.aggregate;
    const matchStage = gradeKey
      ? { _openid: openid, lastPracticeAt: _.exists(true), $or: [{ grade: gradeKey }, { gradeBase: gradeKey }] }
      : { _openid: openid, lastPracticeAt: _.exists(true) };
    // aggregate 不能直接用 _.and/_.or，手写 $or
    const agg = await db.collection('wrongs')
      .aggregate()
      .match(matchStage)
      .group({
        _id: null,
        practiced: $.sum(1),
        correct: $.sum($.cond({ if: $.eq(['$lastCorrect', true]), then: 1, else: 0 }))
      })
      .end();
    const row = (agg.list && agg.list[0]) || {};
    practiced = row.practiced || 0;
    correct = row.correct || 0;
  } catch (e) {
    // aggregate 不可用则回退到分页拉取，但取消 10k 上限（最多到安全上限 50k）
    try {
      let skip = 0, batch = 0;
      do {
        const wr = await db.collection('wrongs').where(where).field({ lastPracticeAt: true, lastCorrect: true }).skip(skip).limit(1000).get();
        (wr.data || []).forEach(w => {
          if (!w.lastPracticeAt) return;
          practiced++;
          if (w.lastCorrect) correct++;
        });
        batch = (wr.data || []).length;
        skip += batch;
      } while (batch === 1000 && skip < 50000);
    } catch (_) {}
  }

  const accuracy = practiced ? Math.round(correct / practiced * 100) : 0;

  return {
    stats: {
      wrong: wrongTotal,
      paper: paperTotal,
      book: bookTotal,
      accuracy,
      practiced
    }
  };
};
