// addWrong: 新增一道错题
const cloud = require('wx-server-sdk');
cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV });
const db = cloud.database();
const { isOwnedPath } = require('./_shared/path-guard');

const SUBJECT_WHITELIST = ['语文','数学','英语','物理','化学','生物','政治','历史','地理','信息技术','其他'];
function normalizeSubject(s) {
  s = String(s || '').trim();
  return SUBJECT_WHITELIST.includes(s) ? s : '其他'; // I5
}

const NO_TERM_GRADES = new Set([
  '大一', '大二', '大三', '大四',
  '考研', '考公务员', '考教师证', '司法考试', '注册会计师', '其他', '其他年级'
]);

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

function cleanString(v, max = 1000) {
  if (v == null) return '';
  return String(v).slice(0, max);
}

function cleanRect(rect) {
  if (!rect || typeof rect !== 'object' || Array.isArray(rect)) return null;
  const pick = (k) => Number.isFinite(Number(rect[k])) ? Number(rect[k]) : 0;
  // 不再在 rect 内冗余存 label；label 已被 top-level title 存下
  return {
    x: pick('x'),
    y: pick('y'),
    w: Math.max(0, pick('w')),
    h: Math.max(0, pick('h'))
  };
}

exports.main = async (event) => {
  const openid = cloud.getWXContext().OPENID;
  if (!openid) return { ok: false, msg: '未登录' };
  // M5: 拒绝正在注销中的用户的写请求
  try {
    const u = await db.collection('users').where({ _openid: openid, deleting: true }).limit(1).get();
    if (u.data && u.data.length) return { ok: false, msg: 'account_deleting' };
  } catch (_) { /* 查询出错不阻断主链 */ }
  const raw = event || {};
  const bookId = cleanString(raw.bookId, 80);
  const subject = normalizeSubject(cleanString(raw.subject, 40));
  const grade = cleanString(raw.grade, 40);
  const term = cleanString(raw.term, 20);
  const imageFileID = cleanString(raw.imageFileID, 300);
  const title = cleanString(raw.title, 200);
  const source = cleanString(raw.source || '框选', 40);
  const rect = cleanRect(raw.rect);

  if (!imageFileID) return { ok: false, msg: '缺 imageFileID' };
  // 防越权：fileID 路径段必须有一段精确等于调用者 openid。
  // 历史上用 includes(openid) 会被 `cloud://e/wrongs/oVICTIM/foo_oABC_x.jpg`
  // 这类把 openid 拼进文件名的伪造路径绕过；也删除 tmp/ 通配（C7）。
  if (!isOwnedPath(imageFileID, openid)) {
    return { ok: false, msg: 'fileID 不属于当前用户' };
  }
  let gradeMeta = normalizeGradeMeta(grade, term);
  let finalSubject = subject;
  const realBookId = bookId === 'all' ? '' : bookId;
  if (realBookId) {
    try {
      const b = await db.collection('books').doc(realBookId).get();
      if (!b.data || b.data._openid !== openid) return { ok: false, msg: '无权限' };
      // 以 book 为准：防止错题的 subject/grade 与 book 不一致导致“物理题被归入语文本”类的问题
      if (b.data.subject) finalSubject = b.data.subject;
      if (b.data.grade || b.data.gradeBase) {
        gradeMeta = {
          grade: b.data.grade || '',
          gradeBase: b.data.gradeBase || '',
          term: b.data.term || ''
        };
      }
    } catch (e) {
      return { ok: false, msg: '错题本不存在' };
    }
  }

  const r = await db.collection('wrongs').add({
    data: {
      _openid: openid,
      bookId: realBookId,
      subject: finalSubject,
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
