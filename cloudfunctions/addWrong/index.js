// addWrong: 新增一道错题
const cloud = require('wx-server-sdk');
cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV });
const db = cloud.database();

const NO_TERM_GRADES = new Set([
  '大一', '大二', '大三', '大四',
  '考研', '考公务员', '考教师证', '司法考试', '注册会计师', '其他', '其他年级'
]);

function normalizeGrade(g) {
  if (!g) return '';
  const s = String(g).replace(/\s+/g, '');
  if (!s || s === '不限年级' || s === '全部' || s === '年级') return '';
  return s.replace(/上学期/g, '上').replace(/下学期/g, '下');
}

function gradeStem(g) {
  return normalizeGrade(g).replace(/[上下]$/, '');
}

function termFromGrade(g) {
  const s = normalizeGrade(g);
  if (s.endsWith('上')) return '上学期';
  if (s.endsWith('下')) return '下学期';
  return '';
}

function normalizeGradeMeta(grade, term) {
  const combined = normalizeGrade(`${grade || ''}${term || ''}`);
  const base = gradeStem(combined);
  if (!combined || NO_TERM_GRADES.has(base)) {
    return { grade: base || '', gradeBase: base || '', term: '' };
  }
  return { grade: combined, gradeBase: base, term: termFromGrade(combined) };
}

exports.main = async (event) => {
  const openid = cloud.getWXContext().OPENID;
  const {
    bookId = '',
    subject = '',
    grade = '',
    term = '',
    imageFileID = '',
    title = '',
    source = '框选',
    rect = null
  } = event || {};

  if (!imageFileID) return { ok: false, msg: '缺 imageFileID' };
  const gradeMeta = normalizeGradeMeta(grade, term);

  const r = await db.collection('wrongs').add({
    data: {
      _openid: openid,
      bookId: bookId === 'all' ? '' : bookId,
      subject,
      grade: gradeMeta.grade,
      gradeBase: gradeMeta.gradeBase,
      term: gradeMeta.term,
      imageFileID,
      title,
      source,
      rect,
      practiced: 0,
      createdAt: db.serverDate(),
      updatedAt: db.serverDate()
    }
  });

  return { ok: true, id: r._id };
};
