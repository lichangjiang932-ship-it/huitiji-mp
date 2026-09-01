// addWrong: 新增一道错题
const cloud = require('wx-server-sdk');
cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV });
const db = cloud.database();
const { isOwnedPathStrict } = require('./_shared/path-guard');
const { normalizeGradeMeta } = require('./_shared/grade');
const { SUBJECTS, MAX_WRONGS_PER_USER } = require('./_shared/constants');
const TS = require('./_shared/text-sec');
const RL = require('./_shared/rate-limit');
const BC = require('./_shared/book-count');

function normalizeSubject(s) {
  s = String(s || '').trim();
  return SUBJECTS.includes(s) ? s : '其他'; // I5
}

function cleanString(v, max = 1000) {
  if (v == null) return '';
  return String(v).slice(0, max);
}

// fail-open 策略：rect 字段不规范不抛错，只是把异常分量降级为 0/省略 nx/ny/nw/nh。
// 理由：addWrong 是写入主路径，老客户端 / 老数据传上来的 rect 可能缺字段或类型不对
// （比如老版本曾经把 label 写在 rect 内），这里宁可吞掉异常进一条「能用」的记录，
// 也不要因为 rect 校验失败让用户的拍照入库整张挂掉。真正越界的 nx/ny/nw/nh 在
// pickNorm 里夹到 [0,1] 区间，xy/wh 则夹到 ≥ 0。
function cleanRect(rect) {
  if (!rect || typeof rect !== 'object' || Array.isArray(rect)) return null;
  const pick = (k) => Number.isFinite(Number(rect[k])) ? Number(rect[k]) : 0;
  const pickNorm = (k) => {
    const n = Number(rect[k]);
    return Number.isFinite(n) ? Math.max(0, Math.min(1, n)) : null;
  };
  // 不再在 rect 内冗余存 label；label 已被 top-level title 存下
  const out = {
    x: pick('x'),
    y: pick('y'),
    w: Math.max(0, pick('w')),
    h: Math.max(0, pick('h'))
  };
  const nx = pickNorm('nx');
  const ny = pickNorm('ny');
  const nw = pickNorm('nw');
  const nh = pickNorm('nh');
  if (nx !== null && ny !== null && nw > 0 && nh > 0) {
    out.nx = nx;
    out.ny = ny;
    out.nw = nw;
    out.nh = nh;
  }
  return out;
}

exports.main = async (event) => {
  const openid = cloud.getWXContext().OPENID;
  if (!openid) return { ok: false, code: 'unauthenticated', msg: '未登录' };
  // 2026-06-12 全功能 VIP 门禁（新用户 3 天试用）：_shared/vip-gate，VIP_GATE_DISABLED=1 急停
  const vipGate = await require('./_shared/vip-gate').requireVipOrTrial(db, openid);
  if (vipGate) return vipGate;
  // P0-5: 抽 _shared/account-guard，与其他云函数同源一致
  const _agBlocked = await require('./_shared/account-guard').guardNotDeleting(db, openid);
  if (_agBlocked) return _agBlocked;
  // audit4-D: rate-limit。1s/3 次（拍照入库正常节奏 + 2x 裕度）
  if (!await RL.allow(db, 'addWrong:' + openid, 1000, 3)) {
    return { ok:false, code:'rate_limited', msg:'操作过于频繁' };
  }
  // audit4-E: 单用户 wrongs 总量上限。超了拒写，防脚本/bug 灼爆存储。
  // count() 在 10000 量级单次在云开发 < 100ms 可接受；TOCTOU 多 3-5 条不致命，
  // 不需要原子级。db 异常时 fail-open（避免占库抽动把正常写全挂）。
  try {
    const cnt = await db.collection('wrongs').where({ _openid: openid }).count();
    if (cnt && typeof cnt.total === 'number' && cnt.total >= MAX_WRONGS_PER_USER) {
      return { ok:false, code:'wrongs_over_limit',
        msg:`错题总数已达上限 (${MAX_WRONGS_PER_USER})，请先清理部分后重试` };
    }
  } catch (_) { /* fail-open: 限额检查是软保护，db 抖动不拦业务 */ }
  const raw = event || {};
  const bookId = cleanString(raw.bookId, 80);
  const subject = normalizeSubject(cleanString(raw.subject, 40));
  const grade = cleanString(raw.grade, 40);
  const term = cleanString(raw.term, 20);
  const imageFileID = cleanString(raw.imageFileID, 300);
  const title = TS.sanitize(raw.title, { max: 200 });
  const source = cleanString(raw.source || '框选', 40);
  // 学校：前端从用户档案带入（users.school），随题留存便于按学校聚合/筛选。
  // 不敏感、不从 book 继承（book 是科目+年级维度），前端传即可。
  const school = cleanString(raw.school, 48);
  // 业务来源 / 考试类型 / 学年：保存弹窗可选（整套题统一），用于后台标签聚合/筛选。
  // sourceType 区别于上面的 source（'框选/跨页' 技术录入方式）。
  const sourceType = cleanString(raw.sourceType, 20);
  const examType = cleanString(raw.examType, 20);
  const year = cleanString(raw.year, 16);
  const rect = cleanRect(raw.rect);

  if (!imageFileID) return { ok: false, code: 'missing_param', msg: '缺 imageFileID' };
  // 防越权：fileID 路径段必须有一段精确等于调用者 openid。
  // 历史上用 includes(openid) 会被 `cloud://e/wrongs/oVICTIM/foo_oABC_x.jpg`
  // 这类把 openid 拼进文件名的伪造路径绕过；也删除 tmp/ 通配（C7）。
  if (!isOwnedPathStrict(imageFileID, openid)) {
    return { ok: false, code: 'path_not_owned', msg: 'fileID 不属于当前用户' };
  }
  let gradeMeta = normalizeGradeMeta(grade, term);
  let finalSubject = subject;
  const realBookId = bookId === 'all' ? '' : bookId;
  if (realBookId) {
    try {
      const b = await db.collection('books').doc(realBookId).get();
      if (!b.data || b.data._openid !== openid) return { ok: false, code: 'permission_denied', msg: '无权限' };
      if (b.data.deleting) return { ok: false, code: 'book_deleting', msg: '错题本正在删除，请选择其他错题本' };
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
      return { ok: false, code: 'book_not_found', msg: '错题本不存在' };
    }
  }

  // P1-4: 用户写入路径 msgSecCheck（title 是唯一可控文本，其他为枚举）。
  // 2026-07: 改 fail-closed —— 漏审(平台未开通/SDK 抖动)时拒绝入库，而不是放未审文本落库。
  if (title) {
    const sec = await TS.check(cloud, openid, title, { failClosed: true });
    if (!sec.ok) return { ok: false, code: sec.code || 'content_blocked', msg: '标题含有违规信息' };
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
      school,
      sourceType,
      examType,
      year,
      rect,
      practiced: 0,
      // ★ 智能教练：录入即初始化艾宾浩斯复习排期（默认明天第一次复习）。
      // 否则新题 nextReviewAt 为空，永远不会进首页「待复习」提醒（initialReviewPlan 的云端等价实现）。
      mastery: 30,
      reviewIntervalIndex: 0,
      nextReviewAt: new Date(Date.now() + 86400000).toISOString(),
      createdAt: db.serverDate(),
      updatedAt: db.serverDate()
    }
  });

  // book.count 原子维护：新增成功后给所属本子 +1（原来完全不维护 → 只 add 的本子永远显示 0）。
  // 用 _.inc(1) 而非 count()+set，避免并发丢更新。失败不回滚主链路（syncCount 可兜底重算）。
  // audit4 P1-4: 多加一层 _openid where 守门做防御纵深——上方已有 b.data._openid 校验，
  // 但 .doc().update() 单条原子写本身不带 owner 约束，加 where 让万一上游校验绕过也写不动他人本子。
  if (realBookId) {
    // 失败不再静默：applyDelta 会落 error_log(book_count_drift) 并尽力重算自愈，
    // 但无论如何都不让计数同步失败影响入库本身。
    await BC.applyDelta(db, { bookId: realBookId, openid, delta: 1, source: 'addWrong' });
  }

  return { ok: true, id: r._id };
};
