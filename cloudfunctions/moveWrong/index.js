// moveWrong: 批量移动当前用户自己的错题到另一本
const cloud = require('wx-server-sdk');
cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV });
const db = cloud.database();
const _ = db.command;

function cleanString(v, max = 80) {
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

exports.main = async (event = {}) => {
  const openid = cloud.getWXContext().OPENID;
  if (!openid) return { ok: false, code: 'unauthenticated', msg: '未登录' };
  // 2026-06-12 全功能 VIP 门禁（新用户 3 天试用）：_shared/vip-gate，VIP_GATE_DISABLED=1 急停
  const vipGate = await require('./_shared/vip-gate').requireVipOrTrial(db, openid);
  if (vipGate) return vipGate;

  // P0-5: deleting 账号闸门
  try { const { assertNotDeleting } = require('./_shared/account-guard'); await assertNotDeleting(db, openid); }
  catch (e) { return { ok:false, code:e.code, msg:'账号正在注销中，请稍后重试' }; }
  // audit4-D: rate-limit。1s/5 次（跨本子移动高频正常，限制狂点）
  const RL = require('./_shared/rate-limit');
  if (!await RL.allow(db, 'moveWrong:' + openid, 1000, 5)) {
    return { ok:false, code:'rate_limited', msg:'操作过于频繁' };
  }

  const list = cleanIdList(event.ids);
  const targetRaw = cleanString(event.targetBookId, 80);
  if (!list.length) return { ok: false, code: 'missing_param', msg: '缺 ids' };
  if (event.targetBookId == null) return { ok: false, code: 'missing_param', msg: '缺 targetBookId' };

  // '虚拟全科本' (id='all') 在后端存为 '' (空串)
  const target = targetRaw === 'all' ? '' : targetRaw;

  // 目标本必须属于当前用户；移动到全科本('')除外。
  // 归属继承：移入真实本时，题目的 subject/grade/gradeBase/term 从目标本继承——口径与 addWrong
  // 「本子为准」（index.js 内 b.data.subject/grade 覆盖入参）完全同源。这是「快速记录」本分类归档的
  // 关键：快速记录的题 subject/grade 为空，归档进《数学高二上错题试卷》后必须带上科目/年级，
  // 否则会被年级筛选隐藏、详情页也显示不出。
  // 只在目标本该字段非空时才继承 → 移进无科目/年级的自定义本（如「易错本」）不会抹掉题目已有科目/年级。
  const metaPatch = {};
  if (target) {
    const targetDoc = await db.collection('books').doc(target).get().catch(() => null);
    if (!targetDoc || !targetDoc.data || targetDoc.data._openid !== openid) {
      return { ok: false, code: 'permission_denied', msg: '目标错题本不存在或无权限' };
    }
    const tb = targetDoc.data;
    if (tb.subject) metaPatch.subject = tb.subject;
    if (tb.grade || tb.gradeBase) {
      metaPatch.grade = tb.grade || '';
      metaPatch.gradeBase = tb.gradeBase || '';
      metaPatch.term = tb.term || '';
    }
  }

  // 先拉要移动的错题，校验所有 ids 都属于当前用户，并按原 bookId 统计题数
  // （后续用 _.inc 原子增减各本子 count，故需精确知道每个源本子移出多少题）
  let foundCount = 0;
  const movedFromBook = {}; // bookId('' 表全科本) -> 本次从该本子移走的题数
  for (let i = 0; i < list.length; i += 100) {
    const slice = list.slice(i, i + 100);
    const r = await db.collection('wrongs')
      .where({ _id: _.in(slice), _openid: openid })
      .field({ bookId: true })
      .get();
    const rows = r.data || [];
    foundCount += rows.length;
    rows.forEach(d => {
      const b = d.bookId || '';
      movedFromBook[b] = (movedFromBook[b] || 0) + 1;
    });
  }
  if (foundCount !== list.length) {
    return { ok: false, code: 'permission_denied', msg: '部分错题不存在或无权限' };
  }

  // _.in 单次上限 100, 分批
  let total = 0;
  for (let i = 0; i < list.length; i += 100) {
    const slice = list.slice(i, i + 100);
    const r = await db.collection('wrongs')
      .where({ _id: _.in(slice), _openid: openid })
      .update({ data: { bookId: target, ...metaPatch, updatedAt: db.serverDate() } });
    total += (r.stats && r.stats.updated) || 0;
  }

  // H8: 用 _.inc(±n) 原子增减 book.count，替换原来的 count()+update（先读后写有竞态）。
  // 牺牲历史 count 自愈能力换原子性：不再扫存量 wrongs 重算，只保证本次移动增减正确。
  // 每道题从源本子移到 target：源 -n、target +n；源 == target 视为原地未动不计。
  // where({_id, _openid}) 双重守门：即便上游权限校验被绕过，DB 层仍挡跨 owner 写入。
  let intoTarget = 0;
  for (const srcBook of Object.keys(movedFromBook)) {
    if (srcBook === target) continue; // 原地移动，count 不变
    const n = movedFromBook[srcBook];
    intoTarget += n;
    if (srcBook) { // '' 为虚拟全科本，无 count doc，跳过
      try {
        await db.collection('books')
          .where({ _id: srcBook, _openid: openid })
          .update({ data: { count: _.inc(-n) } });
      } catch (e) { /* 忽略 */ }
    }
  }
  if (target && intoTarget) {
    try {
      await db.collection('books')
        .where({ _id: target, _openid: openid })
        .update({ data: { count: _.inc(intoTarget) } });
    } catch (e) { /* 忽略 */ }
  }
  return { ok: true, updated: total };
};
