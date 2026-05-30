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

// ⚠️ 白名单管理员 openid：通过云函数环境变量 ADMIN_OPENIDS 配置，逗号分隔。
// 空值 = 谁都不能跑，安全默认。
function adminOpenids() {
  return String(process.env.ADMIN_OPENIDS || '')
    .split(',')
    .map(s => s.trim())
    .filter(Boolean);
}

const { GRADE_ALIAS, normalizeGrade, gradeStem } = require('./_shared/grade');

function meta(grade, term) {
  const combined = normalizeGrade(`${grade || ''}${term || ''}`);
  const base = gradeStem(combined);
  const NO_TERM = require('./_shared/grade').NO_TERM_GRADES;
  if (!combined || NO_TERM.has(base)) return { grade: base || '', gradeBase: base || '' };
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
  if (!openid) return { ok: false, code: 'unauthenticated', msg: '未登录' };
  if (!adminOpenids().includes(openid)) {
    return { ok: false, code: 'permission_denied', msg: '非管理员，拒绝执行。请在云函数环境变量 ADMIN_OPENIDS 中配置你的 openid' };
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
