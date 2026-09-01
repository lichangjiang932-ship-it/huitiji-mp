// question-bank.js: 共享错题题库（AI 比对验证通过的 Q&A，全员可搜/复用）单一真源。
//
// 设计要点：
// - 只存文本（题目原文/答案/解析/知识点），不存图：规避跨用户图片 fileID 越权 + 学生手写隐私。
// - 入库由服务端在「AI 答案 vs 用户上传答案」比对一致后调用（addToBank），不暴露给客户端直调，
//   避免任意用户往共享库灌内容。questionBank 云函数只读（list/search）。
// - 默认关闭自动共享；仅显式设置 AUTO_SHARE_QUESTION_BANK=1 才入库。
// - dedup：sha1(规范化题目原文 + 学科)，同一用户重复验证不重复计数。
// - 入库前完整分块过 msgSecCheck，共享内容严格 fail-closed。
//
// 用法（aiAnalyzeWrong 内）：
//   const QB = require('./_shared/question-bank');
//   await QB.addToBank(db, cloud, { openid, questionText, subject, answer, aiExplain, grade, knowledgePoints });

const crypto = require('crypto');
const TS = require('./text-sec');

const COLL = 'question_bank';

function normForHash(s) {
  return String(s || '').normalize('NFKC').replace(/\s+/g, '').toLowerCase();
}

function bankHash(questionText, subject) {
  return crypto.createHash('sha1')
    .update(normForHash(questionText) + '|' + normForHash(subject))
    .digest('hex');
}

// 出库给前端的字段投影（去掉 contributor/hash 等内部字段）
function shapeBankDoc(d) {
  return {
    _id: d._id,
    subject: d.subject || '',
    grade: d.grade || '',
    questionText: d.questionText || '',
    answer: d.answer || '',
    aiExplain: d.aiExplain || '',
    knowledgePoints: Array.isArray(d.knowledgePoints) ? d.knowledgePoints : [],
    verifiedCount: d.verifiedCount || 1,
    createdAt: d.createdAt || null
  };
}

function clean(v, max) {
  if (v == null || typeof v === 'object') return '';
  return String(v).slice(0, max);
}

// 服务端入库：dedup → msgSecCheck → 写入。任何异常都不抛（入库失败不能影响 AI 讲题主流程）。
// 返回 { ok, deduped?, id? } 或 { ok:false, code }。
async function addToBank(db, cloud, payload) {
  try {
    if (process.env.AUTO_SHARE_QUESTION_BANK !== '1') {
      return { ok: false, code: 'sharing_disabled' };
    }
    const _ = db.command;
    const openid = payload && payload.openid;
    const questionText = clean(payload && payload.questionText, 4000).trim();
    const subject = clean(payload && payload.subject, 40).trim();
    const answer = clean(payload && payload.answer, 4000).trim();
    const aiExplain = clean(payload && payload.aiExplain, 8000).trim();
    const grade = clean(payload && payload.grade, 40).trim();
    const knowledgePoints = Array.isArray(payload && payload.knowledgePoints)
      ? payload.knowledgePoints.filter(x => typeof x === 'string').slice(0, 5).map(s => s.slice(0, 40))
      : [];

    // 题目原文过短 / 无答案 → 无检索价值且易撞 hash，不入库
    if (!openid || questionText.length < 8 || !answer) return { ok: false, code: 'invalid_param' };

    const hash = bankHash(questionText, subject);
    const verifierHash = crypto.createHash('sha1').update(String(openid)).digest('hex');
    const exist = await db.collection(COLL).where({ hash }).limit(1).get().catch(() => ({ data: [] }));
    if (exist.data && exist.data[0]) {
      const existing = exist.data[0];
      const known = Array.isArray(existing.verifierHashes) ? existing.verifierHashes : [];
      if (known.includes(verifierHash) || existing.contributor === openid) {
        return { ok: true, deduped: true, repeatedVerifier: true, id: existing._id };
      }
      let incremented = false;
      if (typeof db.runTransaction === 'function') {
        await db.runTransaction(async (tx) => {
          const current = await tx.collection(COLL).doc(existing._id).get();
          const doc = (current && current.data) || {};
          const hashes = Array.isArray(doc.verifierHashes) ? doc.verifierHashes : [];
          if (hashes.includes(verifierHash) || doc.contributor === openid) return;
          await tx.collection(COLL).doc(existing._id).update({ data: {
            verifiedCount: (Number(doc.verifiedCount) || 1) + 1,
            verifierHashes: hashes.concat(verifierHash),
            updatedAt: db.serverDate()
          }});
          incremented = true;
        });
      } else {
        // 兼容旧 SDK；生产运行时支持事务，此分支只保证不会对已知重复验证者加计数。
        await db.collection(COLL).doc(existing._id).update({ data: {
          verifiedCount: _.inc(1), verifierHashes: known.concat(verifierHash), updatedAt: db.serverDate()
        }});
        incremented = true;
      }
      return { ok: true, deduped: true, incremented, id: existing._id };
    }

    const sec = await TS.check(cloud, openid, [questionText, answer, aiExplain].join('\n'), { failClosed: true });
    if (!sec.ok) return { ok: false, code: 'content_blocked' };

    const r = await db.collection(COLL).add({
      data: {
        hash, subject, grade,
        questionText: TS.sanitize(questionText, { max: 4000 }),
        answer: TS.sanitize(answer, { max: 4000 }),
        aiExplain: TS.sanitize(aiExplain, { max: 8000 }),
        knowledgePoints,
        verifierHashes: [verifierHash],
        verifiedCount: 1,
        createdAt: db.serverDate(),
        updatedAt: db.serverDate()
      }
    });
    return { ok: true, id: r._id };
  } catch (e) {
    return { ok: false, code: 'internal', msg: (e && e.message) || 'addToBank failed' };
  }
}

module.exports = { COLL, normForHash, bankHash, shapeBankDoc, addToBank };
