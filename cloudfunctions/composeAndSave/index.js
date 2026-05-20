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
