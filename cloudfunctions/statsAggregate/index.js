// statsAggregate: 复习分析三图 + 首页统计
const cloud = require('wx-server-sdk');
cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV });
const db = cloud.database();
const _ = db.command;

exports.main = async (event) => {
  const { range = '7d' } = event;
  const openid = cloud.getWXContext().OPENID;
  const days = range === '30d' ? 30 : 7;
  const since = Date.now() - days * 86400000;

  // 1. 所有错题
  const all = await db.collection('wrongs').where({ _openid: openid }).get();
  const wrongs = all.data;

  // 2. 掌握情况：按 practiced 分档
  const mastery = { 未练习: 0, 练习1次: 0, '练习2-3次': 0, '练习≥4次': 0 };
  wrongs.forEach(w => {
    const p = w.practiced || 0;
    if (p === 0) mastery['未练习']++;
    else if (p === 1) mastery['练习1次']++;
    else if (p <= 3) mastery['练习2-3次']++;
    else mastery['练习≥4次']++;
  });

  // 3. 组卷次数（近 N 天 papers）
  const papers = await db.collection('papers')
    .where({ _openid: openid, createdAt: _.gte(new Date(since)) })
    .get();
  const composeByDay = {};
  for (let i = 0; i < days; i++) {
    const d = new Date(Date.now() - i * 86400000);
    const k = `${d.getMonth()+1}/${d.getDate()}`;
    composeByDay[k] = 0;
  }
  papers.data.forEach(p => {
    const d = new Date(p.createdAt);
    const k = `${d.getMonth()+1}/${d.getDate()}`;
    if (k in composeByDay) composeByDay[k]++;
  });

  // 4. 正确率（近 N 天 lastCorrect 命中/总练习）
  const recentPracticed = wrongs.filter(w =>
    w.lastPracticeAt && w.lastPracticeAt >= since
  );
  const correct = recentPracticed.filter(w => w.lastCorrect).length;
  const accuracy = recentPracticed.length
    ? Math.round(correct / recentPracticed.length * 100)
    : 0;

  // 5. 首页统计
  const stats = {
    wrong: wrongs.length,
    paper: (await db.collection('papers').where({ _openid: openid }).count()).total,
    book: (await db.collection('books').where({ _openid: openid }).count()).total,
    accuracy
  };

  return {
    ok: true,
    mastery,         // {未练习: N, ...}
    compose: composeByDay,  // {'5/12': 2, ...}
    accuracy,        // 0-100
    stats
  };
};
