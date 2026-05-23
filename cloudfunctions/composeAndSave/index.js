// composeAndSave: 组卷保存为 papers 记录
const cloud = require('wx-server-sdk');
cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV });
const db = cloud.database();
const _ = db.command;

function cleanString(v, max = 200) {
  if (v == null || typeof v === 'object') return '';
  return String(v).slice(0, max);
}

function cleanIdList(v, maxItems = 200) {
  if (!Array.isArray(v)) return [];
  return v
    .filter(x => x != null && typeof x !== 'object')
    .map(x => cleanString(x, 80))
    .filter(Boolean)
    .slice(0, maxItems);
}

function cleanSettings(settings = {}) {
  if (!settings || typeof settings !== 'object' || Array.isArray(settings)) return {};
  const hasAnswerPos = settings.answerPos != null;
  const answerPos = cleanString(settings.answerPos || (settings.withAnswer === false ? '不显示' : '题后'), 20);
  return {
    cols: Math.max(1, Math.min(4, parseInt(settings.cols, 10) || 2)),
    size: cleanString(settings.size || 'A4', 20),
    answerPos,
    withAnswer: hasAnswerPos
      ? answerPos !== '不显示'
      : !!settings.withAnswer,
    withScoreLine: settings.withScoreLine !== false,
    copies: Math.max(1, Math.min(99, parseInt(settings.copies, 10) || 1))
  };
}

exports.main = async (event) => {
  event = event || {};
  const wrongIds = cleanIdList(event.wrongIds);
  const settings = cleanSettings(event.settings);
  const title = cleanString(event.title, 120);
  const openid = cloud.getWXContext().OPENID;
  if (!openid) return { ok: false, msg: '未登录' };
  if (!wrongIds.length) return { ok: false, msg: '缺 wrongIds' };

  // M5: 拒绝注销中用户写
  try {
    const u = await db.collection('users').where({ _openid: openid, deleting: true }).limit(1).get();
    if (u.data && u.data.length) return { ok: false, msg: 'account_deleting' };
  } catch (_) {}

  // H1: 总量限制 - papers 每人上限 500
  const papersCount = await db.collection('papers').where({ _openid: openid }).count();
  if ((papersCount.total || 0) >= 500) {
    return { ok: false, msg: 'papers_over_limit', detail: '试卷总数已达上限 (500)，请先删除部分后重试' };
  }

  // H1: 当日调用次数 ≤ 50（事务不必，多生一个试卷圈子小不代表严重超卖）
  try {
    const today = new Date().toISOString().slice(0, 10);
    const composeKey = `compose:${openid}:${today}`;
    const r = await db.collection('ai_quota').doc(composeKey)
      .where({ count: _.lt(50) })
      .update({ data: { count: _.inc(1), updatedAt: db.serverDate() } });
    if (!r || !r.stats || !r.stats.updated) {
      // 可能是首次创建，也可能是已超 50
      try {
        await db.collection('ai_quota').doc(composeKey).set({
          data: { _openid: openid, date: today, kind: 'compose', count: 1, updatedAt: db.serverDate() }
        });
      } catch (_) {
        return { ok: false, msg: 'compose_over_limit', detail: '今日组卷次数已超上限 (50/天)' };
      }
    }
  } catch (e) {
    // 限频本身出错不阻断主链，但落个日志
    console.warn('[composeAndSave] daily limit check failed:', e && e.message);
  }

  // wrongIds 超 100 要分批 (_.in 上限 100)
  let foundCount = 0;
  const subjSet = new Set();
  const gradeSet = new Set();
  const gradeBaseSet = new Set();
  for (let i = 0; i < wrongIds.length; i += 100) {
    const slice = wrongIds.slice(i, i + 100);
    const r = await db.collection('wrongs')
      .where({ _id: _.in(slice), _openid: openid })
      .field({ subject: true, grade: true, gradeBase: true })
      .get();
    foundCount += (r.data || []).length;
    (r.data || []).forEach(x => {
      if (x.subject) subjSet.add(x.subject);
      if (x.grade) gradeSet.add(x.grade);
      if (x.gradeBase) gradeBaseSet.add(x.gradeBase);
    });
  }
  if (foundCount !== wrongIds.length) {
    return { ok: false, msg: '部分错题不存在或无权限' };
  }
  const subjects = [...subjSet];
  const mainSubject = subjects.length === 1 ? subjects[0] : '';
  const grades = [...gradeSet];
  const gradeBases = [...gradeBaseSet];
  const mainGrade = grades.length === 1 ? grades[0] : '';

  const r = await db.collection('papers').add({
    data: {
      _openid: openid,
      title: title || `组卷 ${new Date().toLocaleDateString()}`,
      wrongIds,
      count: wrongIds.length,
      subject: mainSubject,    // 单一学科写入, 混合为 ''
      subjects,                 // 所有涵盖学科
      grade: mainGrade,
      grades,
      gradeBases,
      settings,
      createdAt: db.serverDate()
    }
  });

  return { ok: true, paperId: r._id, count: wrongIds.length };
};
