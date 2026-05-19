// updateWrong: 改写一道错题（练习+1 / mastery / lastCorrect / 任意字段）
const cloud = require('wx-server-sdk');
cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV });
const db = cloud.database();
const _ = db.command;

const ALLOWED = [
  'practiced', 'mastery', 'lastCorrect', 'lastPracticeAt',
  'title', 'tags', 'aiHint', 'ocrText', 'bookId',
  'subject', 'grade', 'gradeBase', 'term',
  'answer', 'knowledge', 'aiAnswer', 'aiExplain', 'aiSteps'
];

exports.main = async (event) => {
  const { id, patch = {}, inc } = event;
  if (!id) return { ok: false, msg: '缺 id' };
  const openid = cloud.getWXContext().OPENID;

  // 白名单字段
  const data = {};
  for (const k of Object.keys(patch)) {
    if (ALLOWED.includes(k)) data[k] = patch[k];
  }
  if (inc && typeof inc === 'object') {
    for (const k of Object.keys(inc)) {
      if (ALLOWED.includes(k)) data[k] = _.inc(Number(inc[k]) || 0);
    }
  }
  data.updatedAt = db.serverDate();

  // 校验归属：只更新当前 openid 自己的
  try {
    const doc = await db.collection('wrongs').doc(id).get();
    if (doc.data._openid && doc.data._openid !== openid) {
      return { ok: false, msg: '无权限' };
    }
  } catch (e) {
    return { ok: false, msg: '记录不存在' };
  }

  const r = await db.collection('wrongs').doc(id).update({ data });
  return { ok: true, stats: r.stats };
};
