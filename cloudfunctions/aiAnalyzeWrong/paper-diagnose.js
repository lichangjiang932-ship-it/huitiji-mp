// aiAnalyzeWrong/paper-diagnose.js · 单次试卷分析（按次付费，op:'paperDiagnose'）
//
// 入参：fileIDs（1~6 张试卷图，按顺序）+ userGrade（可选）。
// 计费：消耗 1 次 users.paperAnalysisCredits（vipOrder 购买 paper_analysis_once 充值）。
//       这是「按次付费」入口，不走 VIP / 不扣每日 AI 配额；额度在 main 分发时就豁免 vip-gate。
// 流程：扣次数(原子) → 下载图转 base64 → 喂多模态模型逐题批改 → JSON 整形 → msgSecCheck →
//       存 paperAnalyses 留档 → 返回报告。任何步骤失败都退还次数（不能扣了钱不出报告）。
//
// 依赖注入（复用 index.js 的底层工具/配置，避免主文件膨胀，与 text-ops.js 同构）。
module.exports = function createPaperDiagnose(ctx) {
  const {
    db, cloud, API_KEY, BASE_URL, MODEL, PROVIDER,
    callChatCompletions, tryParseAIJson, cleanString, cleanStringArray,
    isAllowedBaseUrl, inferImageMime, isOwnedPathStrict, assertNotDeleting, RL
  } = ctx;

  const MAX_PAGES = 6;           // 一份试卷最多 6 张图（控制 token/超时）
  const ERROR_CATS = '细节失误 / 知识点没掌握 / 计算错误 / 概念不清 / 审题不清 / 步骤缺失 / 无（做对）';

  function buildSystemPrompt(grade) {
    const gradeLine = grade ? `学生年级：${grade}，批改与建议按此年级水平。\n` : '';
    return '你是经验丰富的阅卷老师。下面是学生的一份试卷（可能多张图，按顺序是同一份卷子的连续页）。\n'
      + gradeLine
      + '请【逐题】批改诊断，做到：\n'
      + '1. 逐题判断对错（对 / 错 / 部分对）；\n'
      + '2. 对做错或部分对的题，判定错因类别（只能从这些里选一个最贴切的：' + ERROR_CATS + '）；\n'
      + '3. 指出具体问题（错在哪、为什么错，一两句话，要具体不要空话）；\n'
      + '4. 标注该题涉及的核心知识点；\n'
      + '5. 最后给整卷总结：薄弱知识点、总体评价、可执行的提分建议。\n'
      + '只输出 JSON，不要任何额外文字，结构严格如下：\n'
      + '{\n'
      + '  "total": 题目总数(整数),\n'
      + '  "questions": [\n'
      + '    { "no": "题号(如 1 / 2(1))", "verdict": "对|错|部分对", "errorType": "上述类别之一(做对填 无)", "problem": "具体问题(做对可留空)", "knowledge": "涉及知识点" }\n'
      + '  ],\n'
      + '  "weakKnowledge": ["薄弱知识点", ...],\n'
      + '  "summary": "整卷总体评价(2-4 句)",\n'
      + '  "suggestions": ["提分建议", ...]\n'
      + '}';
  }

  // —— 次数扣减（事务原子，杜绝并发下 1 次额度被花两回）——
  async function chargeCredit(openid) {
    const _ = db.command;
    const ur = await db.collection('users').where({ _openid: openid }).limit(1).get();
    const u = ur.data && ur.data[0];
    if (!u) return { ok: false, code: 'no_credit', msg: '没有可用的试卷分析次数，请先购买' };
    let charged = false;
    try {
      await db.runTransaction(async (tx) => {
        const cur = await tx.collection('users').doc(u._id).get();
        const c = (cur.data && cur.data.paperAnalysisCredits) || 0;
        if (c < 1) return;
        await tx.collection('users').doc(u._id).update({
          data: { paperAnalysisCredits: _.inc(-1), updatedAt: db.serverDate() }
        });
        charged = true;
      });
    } catch (e) {
      return { ok: false, code: 'charge_failed', msg: '扣次数失败，请重试' };
    }
    if (!charged) return { ok: false, code: 'no_credit', msg: '没有可用的试卷分析次数，请先购买' };
    return { ok: true, uid: u._id };
  }

  async function refundCredit(uid) {
    const _ = db.command;
    await db.collection('users').doc(uid)
      .update({ data: { paperAnalysisCredits: _.inc(1), updatedAt: db.serverDate() } })
      .catch(() => { /* 退次数失败：留痕但不抛，避免覆盖原始错误 */ });
  }

  async function downloadImageDataUri(fileID) {
    const dl = await cloud.downloadFile({ fileID });
    const buf = dl.fileContent;
    const mime = inferImageMime(buf) || 'image/jpeg';
    return `data:${mime};base64,${buf.toString('base64')}`;
  }

  // AI 输出过 msgSecCheck（与讲题同口径：命中违规拒，SDK 异常/未接入默认 fail-open，STRICT_SEC=1 收紧）
  async function secCheckReport(openid, report) {
    const text = [
      report.summary,
      Array.isArray(report.suggestions) ? report.suggestions.join('\n') : '',
      Array.isArray(report.questions) ? report.questions.map((q) => (q.problem || '') + ' ' + (q.knowledge || '')).join('\n') : '',
      Array.isArray(report.weakKnowledge) ? report.weakKnowledge.join('\n') : ''
    ].filter(Boolean).join('\n').slice(0, 2500);
    if (!text) return null;
    try {
      if (cloud.openapi && cloud.openapi.security &&
          typeof cloud.openapi.security.msgSecCheck === 'function') {
        await cloud.openapi.security.msgSecCheck({ content: text, version: 2, scene: 1, openid });
        return null;
      }
      if (process.env.STRICT_SEC === '1') return { ok: false, code: 'content_blocked', msg: 'content_blocked' };
      return null;
    } catch (secErr) {
      const errStr = JSON.stringify(secErr) + String((secErr && secErr.message) || '');
      if (/87014|risky|content/i.test(errStr)) return { ok: false, code: 'content_blocked', msg: 'content_blocked' };
      return null; // SDK 异常 fail-open
    }
  }

  function shapeReport(parsed) {
    const VERDICTS = ['对', '错', '部分对'];
    const questions = (Array.isArray(parsed.questions) ? parsed.questions : []).slice(0, 60).map((q, i) => ({
      no: cleanString(q && q.no, 12) || String(i + 1),
      verdict: VERDICTS.indexOf(q && q.verdict) >= 0 ? q.verdict : '错',
      errorType: cleanString(q && q.errorType, 12),
      problem: cleanString(q && q.problem, 300),
      knowledge: cleanString(q && q.knowledge, 80)
    }));
    const total = questions.length || (parseInt(parsed.total, 10) || 0);
    const correct = questions.filter((q) => q.verdict === '对').length;
    return {
      total,
      correct,
      wrong: Math.max(0, total - correct),
      questions,
      weakKnowledge: cleanStringArray(parsed.weakKnowledge, 12, 60),
      summary: cleanString(parsed.summary, 1200),
      suggestions: cleanStringArray(parsed.suggestions, 10, 300)
    };
  }

  async function callModel(parts) {
    const payload = {
      model: MODEL,
      messages: [
        { role: 'system', content: parts.system },
        { role: 'user', content: parts.user }
      ],
      response_format: { type: 'json_object' },
      temperature: 0.3,
      max_tokens: 4000
    };
    let resp = await callChatCompletions(payload);
    // 部分兼容服务不支持 response_format → 去掉重试一次
    if (resp.status === 400 || resp.status === 422) {
      const txt = await resp.text();
      if (/response_format|json_object|unsupported|不支持/i.test(txt)) {
        const retry = { ...payload }; delete retry.response_format;
        resp = await callChatCompletions(retry);
      } else {
        return { ok: false, code: 'ai_bad_response', msg: `${PROVIDER} ${resp.status}: ${txt.slice(0, 200)}` };
      }
    }
    if (!resp.ok) {
      const t = await resp.text();
      return { ok: false, code: 'ai_bad_response', msg: `${PROVIDER} ${resp.status}: ${t.slice(0, 200)}` };
    }
    const j = await resp.json();
    const content = j.choices && j.choices[0] && j.choices[0].message && j.choices[0].message.content;
    if (!content) return { ok: false, code: 'ai_bad_response', msg: `${PROVIDER} 空响应` };
    const pr = tryParseAIJson(content);
    if (!pr.ok) return { ok: false, code: 'ai_bad_response', msg: 'JSON 解析失败' };
    return { ok: true, parsed: pr.parsed };
  }

  async function handlePaperDiagnose(event, openid) {
    if (!openid) return { ok: false, code: 'unauthenticated', msg: '未登录' };
    if (PROVIDER !== 'cloudbase-ai' && !API_KEY) return { ok: false, code: 'ai_not_configured', configured: false, msg: 'AI 未配置，请先配置 DEEPSEEK_API_KEY' };
    if (!isAllowedBaseUrl(BASE_URL)) return { ok: false, code: 'ai_domain_blocked', msg: 'AI 服务域名未授权，请联系管理员' };

    try { await assertNotDeleting(db, openid); }
    catch (e) { return { ok: false, code: e.code || 'account_deleting', msg: '账号正在注销中，请稍后重试' }; }

    // AI 调用贵且慢：3s/2 次防连点
    if (!await RL.allow(db, 'paperDiagnose:' + openid, 3000, 2)) {
      return { ok: false, code: 'rate_limited', msg: '操作过于频繁' };
    }

    const fileIDs = (Array.isArray(event.fileIDs) ? event.fileIDs : [])
      .filter((s) => typeof s === 'string' && s).slice(0, MAX_PAGES);
    if (!fileIDs.length) return { ok: false, code: 'missing_param', msg: '请先上传试卷图片' };
    // 归属校验：只接受路径严格属于本人的图（paper-analysis/<openid>/...），防拿他人 fileID 蹭分析
    for (const fid of fileIDs) {
      if (!isOwnedPathStrict(fid, openid)) return { ok: false, code: 'permission_denied', msg: '无权限' };
    }

    // 先扣次数（fail-closed），后续任何失败都退还
    const charge = await chargeCredit(openid);
    if (!charge.ok) return charge;
    const uid = charge.uid;

    try {
      const userParts = [{
        type: 'text',
        text: '这是学生的一份试卷，共 ' + fileIDs.length + ' 张图（按顺序）。请逐题批改诊断，严格按系统指令输出 JSON。'
      }];
      for (const fid of fileIDs) {
        userParts.push({ type: 'image_url', image_url: { url: await downloadImageDataUri(fid) } });
      }

      const grade = cleanString(event.userGrade, 20);
      const r = await callModel({ system: buildSystemPrompt(grade), user: userParts });
      if (!r.ok) { await refundCredit(uid); return r; }

      const report = shapeReport(r.parsed);
      if (!report.questions.length) { await refundCredit(uid); return { ok: false, code: 'ai_bad_response', msg: '没能识别出题目，请确认拍的是清晰的试卷' }; }

      const blocked = await secCheckReport(openid, report);
      if (blocked) { await refundCredit(uid); return blocked; }

      // 留档（失败不影响返回报告）
      let id = '';
      try {
        const add = await db.collection('paperAnalyses').add({
          data: { _openid: openid, createdAt: db.serverDate(), pageCount: fileIDs.length, fileIDs, report }
        });
        id = add && add._id;
      } catch (_) { /* 留档失败：报告照常返回 */ }

      return { ok: true, id, report, model: MODEL };
    } catch (e) {
      await refundCredit(uid);
      if (e && (e.name === 'AbortError' || /aborted/i.test(e.message || ''))) {
        return { ok: false, code: 'ai_timeout', msg: 'AI 分析超时，已退回本次次数，请重试' };
      }
      return { ok: false, code: 'internal', msg: '分析失败，已退回本次次数：' + ((e && e.message) || '') };
    }
  }

  return { handlePaperDiagnose };
};
