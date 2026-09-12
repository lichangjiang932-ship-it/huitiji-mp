// composeAndSave: 组卷保存为 papers 记录
const cloud = require('wx-server-sdk');
cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV });
const db = cloud.database();
const _ = db.command;
const TS = require('./_shared/text-sec');
const Log = require('./_shared/log');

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
    // 默认 1 栏（卷样）；用户可在 print 页改为 2/3/4
    cols: Math.max(1, Math.min(4, parseInt(settings.cols, 10) || 1)),
    size: cleanString(settings.size || 'A4', 20),
    answerPos,
    withAnswer: hasAnswerPos
      ? answerPos !== '不显示'
      : !!settings.withAnswer,
    withScoreLine: settings.withScoreLine !== false,
    // 考卷默认不贴原图（用户主动开）
    withImage: settings.withImage === true,
    // 默认不显示解析（用户主动开）
    withExplain: settings.withExplain === true,
    // 题型分大题：默认开（本次新功能、老数据同享）
    groupByType: settings.groupByType !== false,
    copies: Math.max(1, Math.min(99, parseInt(settings.copies, 10) || 1))
  };
}

async function refundQuota(db, papersKey, quotaCharged, composeKey, dailyQuotaCharged) {
  const _ = db.command;
  // 2026-09：以下两处原先写 `.doc(key).where(cond).update()` —— 该链式形态在
  // @cloudbase/database 的 DocumentReference 上不存在（where 在 Query 上）。
  // 一旦运行时也不支持，异常会被这里的 catch 吞成一条 warn →
  // **退款静默失效（名额被永久锁定）**。统一改为官方支持、语义等价的
  // `collection.where({ _id, ...条件 }).update()`。
  if (quotaCharged) {
    try {
      // P0-4: total > 0 条件防止并发 refund 把 total 推到负数（导致 500 道上限失效）
      await db.collection('papers_quota')
        .where({ _id: papersKey, total: _.gt(0) })
        .update({ data: { total: _.inc(-1), updatedAt: db.serverDate() } });
    } catch (e) {
      Log.warn('[composeAndSave] papers_quota refund failed:', e && e.message);
    }
  }
  if (dailyQuotaCharged && composeKey) {
    try {
      await db.collection('ai_quota')
        .where({ _id: composeKey, count: _.gt(0) })
        .update({ data: { count: _.inc(-1), updatedAt: db.serverDate() } });
    } catch (e) {
      Log.warn('[composeAndSave] daily quota refund failed:', e && e.message);
    }
  }
}

exports.main = async (event) => {
  event = event || {};
  const wrongIds = cleanIdList(event.wrongIds);
  const settings = cleanSettings(event.settings);
  const title = TS.sanitize(cleanString(event.title, 120), { max: 120 });
  const openid = cloud.getWXContext().OPENID;
  if (!openid) return { ok: false, code: 'unauthenticated', msg: '未登录' };
  // 2026-06-12 全功能 VIP 门禁（新用户 3 天试用）：_shared/vip-gate，VIP_GATE_DISABLED=1 急停
  const vipGate = await require('./_shared/vip-gate').requireVipOrTrial(db, openid);
  if (vipGate) return vipGate;
  if (!wrongIds.length) return { ok: false, code: 'missing_param', msg: '缺 wrongIds' };

  // P0-5: 抽 _shared/account-guard
  const _agBlocked = await require('./_shared/account-guard').guardNotDeleting(db, openid);
  if (_agBlocked) return _agBlocked;
  // audit4-D: rate-limit。2s/3 次（组卷是贵动作，需限制连点；与 「每日 50 次」等全天阈值互补）
  const RL = require('./_shared/rate-limit');
  if (!await RL.allow(db, 'composeAndSave:' + openid, 2000, 3)) {
    return { ok:false, code:'rate_limited', msg:'操作过于频繁' };
  }

  // P0: 用户输入的标题落库 + 嵌入 PDF，必须过 msgSecCheck（与 addWrong 同口径）。
  // 放在扣配额之前——命中违禁词直接拒，不占用 papers/每日组卷名额（无需退配额）。
  // 2026-07: 改 fail-closed —— 内容拒与漏审(平台未开通/SDK 抖动)都拒，标题会嵌进 PDF 对外分发。
  if (title) {
    const sec = await TS.check(cloud, openid, title, { failClosed: true });
    if (!sec.ok) return { ok: false, code: sec.code || 'content_blocked', msg: '试卷标题含有违规信息' };
  }

  // P0-5 收尾：全局 AI 成本熔断（组卷走 AI 出题，与讲题共享全站总闸）。
  // 放在 secCheck 之后——违禁内容拒绝时不消耗熔断计数（与「内容拒不占名额」语义一致）。
  const capBlock = await require('./_shared/cost-guard').assertGlobalAICap(db);
  if (capBlock) return capBlock;

    // P0-6: papers 上限 500 改原子 —— 用 papers_quota 条件 inc，避免 count() + add 的 TOCTOU。
  // 路径：
  //   1. 条件 update：{_id: paperKey, total: _.lt(500)} 上 inc(1)。stats.updated===1 拿到名额。
  //   2. updated===0 可能是首次或已超：probe 后 set 初始 total=1 或返回 over_limit。
  //   3. 后续 papers.add 失败时，回滚 total: _.inc(-1) 避免锁定名额。
  const papersKey = `papers:${openid}`;
  let quotaCharged = false;
  let composeKey = '';
  let dailyQuotaCharged = false;
  try {
    const ur = await db.collection('papers_quota')
      .where({ _id: papersKey, total: _.lt(500) })
      .update({ data: { total: _.inc(1), updatedAt: db.serverDate() } });
    if (ur && ur.stats && ur.stats.updated > 0) {
      quotaCharged = true;
    } else {
      // 区分 "doc 不存在" 与 "已超限"
      const probe = await db.collection('papers_quota').doc(papersKey).get().catch(() => null);
      if (probe && probe.data) {
        if ((probe.data.total || 0) >= 500) {
          return { ok: false, code: 'papers_over_limit', msg: 'papers_over_limit', detail: '试卷总数已达上限 (500)，请先删除部分后重试' };
        }
      }
      // 首次创建或 doc 丢失，用 set
      try {
        await db.collection('papers_quota').doc(papersKey).set({
          data: { _openid: openid, total: 1, updatedAt: db.serverDate() }
        });
        quotaCharged = true;
      } catch (_) {
        // 并发 set 冲突：再试一次条件 inc
        const ur2 = await db.collection('papers_quota')
          .where({ _id: papersKey, total: _.lt(500) })
          .update({ data: { total: _.inc(1), updatedAt: db.serverDate() } });
        if (ur2 && ur2.stats && ur2.stats.updated > 0) {
          quotaCharged = true;
        } else {
          return { ok: false, code: 'papers_over_limit', msg: 'papers_over_limit', detail: '试卷总数已达上限 (500)，请先删除部分后重试' };
        }
      }
    }
  } catch (e) {
    // 报错不能静默放行——走 fallback count()，只象徵性拦截
    Log.warn('[composeAndSave] papers_quota atomic failed:', e && e.message);
    const papersCount = await db.collection('papers').where({ _openid: openid }).count();
    if ((papersCount.total || 0) >= 500) {
      return { ok: false, code: 'papers_over_limit', msg: 'papers_over_limit', detail: '试卷总数已达上限 (500)' };
    }
  }

  // H1: 当日调用次数 ≤ 50（事务不必，多生一个试卷圈子小不代表严重超卖）
  try {
    const today = require('./_shared/day-key').cnDayKey(); // 北京时间业务日
    composeKey = `compose:${openid}:${today}`;
    const r = await db.collection('ai_quota')
      .where({ _id: composeKey, count: _.lt(50) })
      .update({ data: { count: _.inc(1), updatedAt: db.serverDate() } });
    if (!r || !r.stats || !r.stats.updated) {
      // 可能是首次创建，也可能是已超 50
      const probe = await db.collection('ai_quota').doc(composeKey).get().catch(() => null);
      if (probe && probe.data) {
        if ((probe.data.count || 0) >= 50) {
          await refundQuota(db, papersKey, quotaCharged, composeKey, dailyQuotaCharged);
          return { ok: false, code: 'papers_over_limit', msg: 'compose_over_limit', detail: '今日组卷次数已超上限 (50/天)' };
        }
        const r2 = await db.collection('ai_quota')
          .where({ _id: composeKey, count: _.lt(50) })
          .update({ data: { count: _.inc(1), updatedAt: db.serverDate() } });
        if (r2 && r2.stats && r2.stats.updated) {
          dailyQuotaCharged = true;
        } else {
          await refundQuota(db, papersKey, quotaCharged, composeKey, dailyQuotaCharged);
          return { ok: false, code: 'papers_over_limit', msg: 'compose_over_limit', detail: '今日组卷次数已超上限 (50/天)' };
        }
      } else {
        try {
          await db.collection('ai_quota').doc(composeKey).set({
            data: { _openid: openid, date: `compose_${today}`, kind: 'compose', count: 1, updatedAt: db.serverDate() }
          });
          dailyQuotaCharged = true;
        } catch (_) {
          const r2 = await db.collection('ai_quota')
            .where({ _id: composeKey, count: _.lt(50) })
            .update({ data: { count: _.inc(1), updatedAt: db.serverDate() } });
          if (r2 && r2.stats && r2.stats.updated) {
            dailyQuotaCharged = true;
          } else {
            await refundQuota(db, papersKey, quotaCharged, composeKey, dailyQuotaCharged);
            return { ok: false, code: 'papers_over_limit', msg: 'compose_over_limit', detail: '今日组卷次数已超上限 (50/天)' };
          }
        }
      }
    } else {
      dailyQuotaCharged = true;
    }
  } catch (e) {
    // 限频本身出错不阻断主链，但落个日志
    Log.warn('[composeAndSave] daily limit check failed:', e && e.message);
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
    await refundQuota(db, papersKey, quotaCharged, composeKey, dailyQuotaCharged);
    return { ok: false, code: 'permission_denied', msg: '部分错题不存在或无权限' };
  }
  const subjects = [...subjSet];
  const mainSubject = subjects.length === 1 ? subjects[0] : '';
  const grades = [...gradeSet];
  const gradeBases = [...gradeBaseSet];
  const mainGrade = grades.length === 1 ? grades[0] : '';

  let r;
  try {
    r = await db.collection('papers').add({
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
  } catch (e) {
    // P0-6: papers.add 失败时回滚 quota，不要锁定名额
    await refundQuota(db, papersKey, quotaCharged, composeKey, dailyQuotaCharged);
    throw e;
  }

  return { ok: true, paperId: r._id, count: wrongIds.length };
};

// 仅供测试：不影响云函数运行时。
exports._cleanSettings = cleanSettings;
exports._refundQuota = refundQuota;
