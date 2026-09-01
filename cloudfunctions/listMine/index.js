// 聚合统计 + 最近列表，给文档页和首页用
const cloud = require('wx-server-sdk');
cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV });
const db = cloud.database();
const _ = db.command;

const { normalizeGrade } = require('./_shared/grade');
const Log = require('./_shared/log');

exports.main = async (event = {}) => {
  const openid = cloud.getWXContext().OPENID;
  if (!openid) {
    return { ok: false, code: 'unauthenticated', stats: { wrong: 0, paper: 0, book: 0, accuracy: 0, practiced: 0 } };
  }
  // rate-limit：聚合统计跑多条 count/aggregate，1s/5 防狂点刷 DB
  const RL = require('./_shared/rate-limit');
  if (!await RL.allow(db, 'listMine:' + openid, 1000, 5)) {
    return { ok: false, code: 'rate_limited', msg: '操作过于频繁' };
  }
  const gradeKey = normalizeGrade(event.grade);
  const baseWhere = { _openid: openid };
  const where = gradeKey
    ? _.and([baseWhere, _.or([{ grade: gradeKey }, { gradeBase: gradeKey }])])
    : baseWhere;

  let wrongTotal = 0, paperTotal = 0, bookTotal = 0;
  let practiced = 0, correct = 0;
  const failures = [];

  try {
    const r = await db.collection('wrongs').where(where).count();
    wrongTotal = r.total || 0;
  } catch (e) {
    failures.push('wrong');
    Log.warn('listMine: wrongs count failed', e);
  }
  try {
    const r = await db.collection('papers').where(where).count();
    paperTotal = r.total || 0;
  } catch (e) {
    failures.push('paper');
    Log.warn('listMine: papers count failed', e);
  }
  try {
    const r = await db.collection('books').where(where).count();
    bookTotal = r.total || 0;
  } catch (e) {
    failures.push('book');
    Log.warn('listMine: books count failed', e);
  }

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
    // aggregate 不可用时的兜底。原来循环拉最多 5 万条到内存做聚合：
    // 单次调用几十 MB + 50 次串行 RPC，稳定超时，且首页每次进都跑。
    // 改成两次 count()（走 idx_last_practice 索引，不搬运文档）：
    //   practiced = 有 lastPracticeAt 的条数
    //   correct   = 其中 lastCorrect:true 的条数
    // 语义与 aggregate 完全一致，成本从 O(N) 文档传输降到两次索引计数。
    Log.warn('listMine: aggregate unavailable, falling back to count()', e);
    try {
      const practicedWhere = gradeKey
        ? _.and([baseWhere, _.or([{ grade: gradeKey }, { gradeBase: gradeKey }]), { lastPracticeAt: _.exists(true) }])
        : _.and([baseWhere, { lastPracticeAt: _.exists(true) }]);
      const correctWhere = gradeKey
        ? _.and([baseWhere, _.or([{ grade: gradeKey }, { gradeBase: gradeKey }]), { lastPracticeAt: _.exists(true) }, { lastCorrect: true }])
        : _.and([baseWhere, { lastPracticeAt: _.exists(true) }, { lastCorrect: true }]);
      const [pr, cr] = await Promise.all([
        db.collection('wrongs').where(practicedWhere).count(),
        db.collection('wrongs').where(correctWhere).count()
      ]);
      practiced = (pr && pr.total) || 0;
      correct = (cr && cr.total) || 0;
    } catch (fallbackError) {
      failures.push('accuracy');
      Log.warn('listMine: count fallback failed', fallbackError);
    }
  }

  const accuracy = practiced ? Math.round(correct / practiced * 100) : 0;

  return {
    ok: true,
    partial: failures.length > 0,
    code: failures.length ? 'partial_data' : undefined,
    unavailable: failures,
    stats: {
      wrong: wrongTotal,
      paper: paperTotal,
      book: bookTotal,
      accuracy,
      practiced
    }
  };
};
