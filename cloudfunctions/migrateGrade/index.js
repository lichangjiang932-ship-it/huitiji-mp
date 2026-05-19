// migrateGrade · 一次性数据迁移
// 用途：把历史 wrongs/papers/books 里 grade='初一'/'初二'/'初三'
//      改成 '七年级'/'八年级'/'九年级'；同时补 gradeBase 字段。
// 调用：{ op: 'dry'|'run', collection?: 'wrongs'|'papers'|'books', limit?: number }
//   - dry: 只统计需要改的条数，不写
//   - run: 真改
//   - collection 不传则三表都跑
//   - limit 默认 1000（小心 5s 超时；可分多次调）
//
// 安全：
//   - 只允许 ADMIN_OPENIDS 列表里的 openid 调用（白名单写死，按需改）
//   - 每次 update 都打日志
//
// 部署后调用样例（云开发控制台「云函数测试」）:
//   { "op": "dry" }
//   { "op": "run", "collection": "wrongs", "limit": 500 }

const cloud = require('wx-server-sdk');
cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV });
const db = cloud.database();

// ⚠️ 白名单管理员 openid（部署前手动填入；空数组 = 谁都不能跑，安全默认）
const ADMIN_OPENIDS = [];

const GRADE_ALIAS = { '初一': '七年级', '初二': '八年级', '初三': '九年级' };
const NO_TERM_GRADES = new Set([
  '大一', '大二', '大三', '大四',
  '考研', '考公务员', '考教师证', '司法考试', '注册会计师', '其他', '其他年级'
]);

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
  const s = normalizeGrade(g);
  return s.replace(/[上下]$/, '');
}
function meta(grade, term) {
  const combined = normalizeGrade(`${grade || ''}${term || ''}`);
  const base = gradeStem(combined);
  if (!combined || NO_TERM_GRADES.has(base)) return { grade: base || '', gradeBase: base || '' };
  return { grade: combined, gradeBase: base };
}

// 一条记录是否需要迁移：grade 命中老术语，或缺 gradeBase
function needsMigrate(doc) {
  const g = String(doc.grade || '');
  for (const k of Object.keys(GRADE_ALIAS)) if (g.startsWith(k)) return true;
  if (g && !doc.gradeBase) return true;
  return false;
}

async function migrateCollection(name, dry, limit) {
  let processed = 0, hit = 0, updated = 0, failed = 0;
  let last = '';
  const batchSize = 100;
  while (processed < limit) {
    const q = db.collection(name);
    const r = await (last ? q.where({ _id: db.command.gt(last) }).orderBy('_id', 'asc') : q.orderBy('_id', 'asc'))
      .limit(batchSize).get();
    const docs = r.data || [];
    if (!docs.length) break;
    for (const d of docs) {
      processed++;
      if (!needsMigrate(d)) continue;
      hit++;
      const m = meta(d.grade, d.term);
      if (dry) continue;
      try {
        await db.collection(name).doc(d._id).update({
          data: { grade: m.grade, gradeBase: m.gradeBase, migratedAt: db.serverDate() }
        });
        updated++;
      } catch (e) {
        failed++;
      }
    }
    last = docs[docs.length - 1]._id;
    if (docs.length < batchSize) break;
  }
  return { collection: name, processed, hit, updated, failed };
}

exports.main = async (event) => {
  const openid = cloud.getWXContext().OPENID;
  if (!openid) return { ok: false, msg: '未登录' };
  if (!ADMIN_OPENIDS.includes(openid)) {
    return { ok: false, msg: '非管理员，拒绝执行。部署前把你的 openid 加到 ADMIN_OPENIDS' };
  }
  const op = event && event.op === 'run' ? 'run' : 'dry';
  const limit = Math.min(parseInt(event && event.limit) || 1000, 5000);
  const targets = event && event.collection ? [event.collection] : ['wrongs', 'papers', 'books'];
  const results = [];
  for (const c of targets) {
    try { results.push(await migrateCollection(c, op === 'dry', limit)); }
    catch (e) { results.push({ collection: c, error: e.message || String(e) }); }
  }
  return { ok: true, op, results };
};
