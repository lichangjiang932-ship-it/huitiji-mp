// generatePaper: 把 paper 渲染成可打印 HTML, 上传云存储, 返回可访问 tempURL
// 调用: { paperId } → { ok, fileID, tempURL }
const cloud = require('wx-server-sdk');
cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV });
const db = cloud.database();
const _ = db.command;
const { paperStyles } = require('./_shared/paper-styles');

function esc(s) {
  return String(s == null ? '' : s)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

// === 题型分组 ===
const TYPE_ORDER = ['单选','多选','判断','填空','计算','应用','解答','阅读','作文','其他'];
const TYPE_LABELS = { '单选':'单选题','多选':'多选题','判断':'判断题','填空':'填空题','计算':'计算题','应用':'应用题','解答':'解答题','阅读':'阅读题','作文':'作文题','其他':'其他题' };
const CN_NUMS = ['一','二','三','四','五','六','七','八','九','十'];

// 按 TYPE_ORDER 分组，组内保持 wrongs 原顺序。
// 返回 [{type, label, items:[{w, idx}]}] —— idx 是全卷连续编号，从 1 起。
function groupByType(wrongs) {
  const buckets = new Map();
  TYPE_ORDER.forEach(t => buckets.set(t, []));
  wrongs.forEach((w, i) => {
    const t = (w && w.questionType && TYPE_ORDER.includes(w.questionType)) ? w.questionType : '其他';
    buckets.get(t).push({ w, origIdx: i });
  });
  // 连续编号
  let n = 0;
  const groups = [];
  TYPE_ORDER.forEach(t => {
    const arr = buckets.get(t);
    if (!arr.length) return;
    groups.push({
      type: t,
      label: TYPE_LABELS[t] || t,
      items: arr.map(({ w, origIdx }) => ({ w, idx: ++n, origIdx }))
    });
  });
  return groups;
}

exports._groupByType = groupByType;
exports._TYPE_ORDER = TYPE_ORDER;

// 只允许安全协议的 URL，防止 javascript: / data: 等注入
function escUrl(u) {
  const s = esc(u);
  if (!s) return '';
  const lower = s.toLowerCase();
  if (/^(https?:|cloud:)/.test(lower)) return s;
  // 相对路径或未知协议直接丢弃
  return '';
}

// 多点平铺水印：6 列 × 8 行 = 48 个点；F12 删除任意单个 div 后剩余 ≥ 47 个仍可见
function renderTiledWatermark(text) {
  const cols = 6, rows = 8;
  const cells = [];
  const safeText = esc(text);
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      const left = ((c + 0.5) * (100 / cols)).toFixed(2);
      const top = ((r + 0.5) * (100 / rows)).toFixed(2);
      // 错位排列：奇数行左移半格
      const offset = (r % 2) ? (50 / cols).toFixed(2) : '0';
      cells.push(`<div class="wm-cell" style="left:calc(${left}% - ${offset}rpx);top:${top}%">${safeText}</div>`);
    }
  }
  return `<div class="wm-watermark" aria-hidden="true">${cells.join('')}</div>`;
}

function renderHTML(paper, wrongs) {
  const s = paper.settings || {};
  const cols = s.cols || 1;
  const size = s.size || 'A4';
  const answerPos = s.answerPos || (s.withAnswer === false ? '不显示' : '题后');
  const withScoreLine = s.withScoreLine !== false;
  const withImage = s.withImage === true;
  const withExplain = s.withExplain === true;
  // 默认开启按题型分大题（本轮新功能默认体验）
  const groupByType_ = s.groupByType !== false;
  const title = paper.title || '错题练习卷';

  // 题干：ocrText 优先 > title > 占位。按换行划段、转为 <p>
  function questionBody(w) {
    const raw = (w.ocrText && w.ocrText.trim()) || (w.title && w.title.trim()) || '';
    if (!raw) return '<p class="q-body muted">（未提取题文，请查看原图）</p>';
    return raw.split(/\n+/).map(line => `<p class="q-body">${esc(line)}</p>`).join('');
  }

  // 单题渲染（题号可传入）
  function renderOneQ(w, idx) {
    const meta = [w.subject, w.grade].filter(Boolean).join(' · ');
    const tailAns = answerPos === '题后' && (w.aiAnswer || w.answer)
      ? `<div class="ans">【答案】${esc(w.aiAnswer || w.answer)}</div>` : '';
    const img = (withImage && w.imageUrl)
      ? `<img class="q-img" src="${escUrl(w.imageUrl)}" />` : '';
    return `
      <div class="q">
        <div class="q-head">
          <span class="q-num">${idx}.</span>
          <span class="q-score">（&nbsp;&nbsp;&nbsp;&nbsp;分）</span>
          ${meta ? `<span class="q-meta">${esc(meta)}</span>` : ''}
        </div>
        <div class="q-text">${questionBody(w)}</div>
        ${img}
        <div class="answer-area">
          <div class="answer-line"></div>
          <div class="answer-line"></div>
          <div class="answer-line"></div>
          <div class="answer-line"></div>
          <div class="answer-line"></div>
          <div class="answer-line"></div>
        </div>
        ${tailAns}
      </div>`;
  }

  // 题目区——考卷版（可选按题型分大题）
  let qBlocks;
  let groups; // 供卷末同步分组使用
  if (groupByType_ && wrongs.length) {
    groups = groupByType(wrongs);
    qBlocks = groups.map((g, gi) => {
      const cn = CN_NUMS[gi] || (gi + 1);
      const head = `<div class="section-head">${cn}、${esc(g.label)}（共 ${g.items.length} 题）</div>`;
      const body = g.items.map(it => renderOneQ(it.w, it.idx)).join('');
      return `<div class="section">${head}${body}</div>`;
    }).join('');
  } else {
    qBlocks = wrongs.map((w, i) => renderOneQ(w, i + 1)).join('');
  }

  // 卷末参考答案 （+ 可选解析）——同步分组
  function renderAnswerLine(w, idx, showAns, withExp) {
    const ansLine = showAns
      ? `<div class="tail-ans">${idx}. ${esc(w.aiAnswer || w.answer || '—')}</div>` : '';
    const explainBlock = (withExp && (w.aiExplain || (w.aiSteps && w.aiSteps.length))) ? `
      <div class="tail-explain">
        ${!showAns ? `<div class="tail-ans">${idx}. ${esc(w.aiAnswer || w.answer || '—')}</div>` : ''}
        ${w.aiExplain ? `<div class="tail-explain-body"><span class="tail-tag">【解析】</span>${esc(w.aiExplain)}</div>` : ''}
        ${(w.aiSteps && w.aiSteps.length) ? `<div class="tail-explain-body"><span class="tail-tag">【步骤】</span>${w.aiSteps.map((st, k) => `<div class="tail-step">${k + 1}) ${esc(st)}</div>`).join('')}</div>` : ''}
      </div>` : '';
    return ansLine + explainBlock;
  }

  const tailAnswers = (answerPos === '卷末' || withExplain) ? (() => {
    const showAnswerHere = answerPos === '卷末';
    let body;
    if (groupByType_ && wrongs.length) {
      const grps = groups || groupByType(wrongs);
      body = grps.map((g, gi) => {
        const cn = CN_NUMS[gi] || (gi + 1);
        const head = `<div class="section-head tail-section-head">${cn}、${esc(g.label)}</div>`;
        const lines = g.items.map(it => renderAnswerLine(it.w, it.idx, showAnswerHere, withExplain))
          .join('<div class="tail-sep"></div>');
        return `<div class="tail-section">${head}${lines}</div>`;
      }).join('');
    } else {
      body = wrongs.map((w, i) => renderAnswerLine(w, i + 1, showAnswerHere, withExplain))
        .join('<div class="tail-sep"></div>');
    }
    return `<div class="page-break"></div>
       <div class="tail">
         <h2>${withExplain ? '参考答案与解析' : '参考答案'}</h2>
         ${body}
       </div>`;
  })() : '';

  return `<!DOCTYPE html>
<html lang="zh-CN">
<head>
<meta charset="utf-8"/>
<title>${esc(title || '错题练习卷')}</title>
<style>${paperStyles({ size, cols })}</style>
</head>
<body>
  <div class="hint">浏览器菜单 → 打印（Ctrl/⌘ + P）→ 目标“另存为 PDF”即可下载。当前设置：${esc(size)} · ${cols} 栏 · 原图${withImage ? '显示' : '隐藏'} · 解析${withExplain ? '含' : '不含'} · 答案${esc(answerPos)} · ${groupByType_ ? '按题型分大题' : '不分组'}。</div>
  <h1>${esc(title)}</h1>
  <div class="subtitle">（汇题辑 · 复习用 · 非原卷）</div>
  <div class="header-box">
    <div class="h-cell">姓名：<span class="h-line"></span></div>
    <div class="h-cell">班级：<span class="h-line short"></span></div>
    <div class="h-cell">学号：<span class="h-line short"></span></div>
    <div class="h-cell">座位：<span class="h-line short"></span></div>
    <div class="h-cell">得分：<span class="h-line short"></span></div>
    <div class="h-cell">日期：<span class="h-line short"></span></div>
    <div class="h-cell">共 ${wrongs.length} 题</div>
  </div>
  ${withScoreLine ? '<div class="scoreline"></div>' : ''}
  <div class="notice">注意事项：请认真阅读题目，在题下横线上作答。保持卷面整洁，字迹清楚。</div>
  <div class="qs">${qBlocks}</div>
  ${tailAnswers}
  ${renderTiledWatermark('汇题辑 · 复习用 · 非原卷')}
  <div class="wm-foot">本卷仅供自测复习使用，请勿用于考试、出版或商业用途。</div>
</body>
</html>`;
}

exports.main = async (event) => {
  const { paperId } = event;
  const openid = cloud.getWXContext().OPENID;
  if (!openid) return { ok: false, code: 'unauthenticated', msg: '未登录' };
  if (!paperId) return { ok: false, code: 'missing_param', msg: '缺 paperId' };

  // 1. 拉 paper
  const pr = await db.collection('papers').doc(paperId).get().catch(() => null);
  const paper = pr && pr.data;
  if (!paper) return { ok: false, code: 'not_found', msg: 'paper 不存在' };
  // 严格归属校验：不接受 _openid 缺失的老文档被距读
  if (paper._openid !== openid) return { ok: false, code: 'permission_denied', msg: '无权限' };

  // 2. 拉错题（带 imageUrl 转换：把 imageFileID 换成 temp URL 给 HTML 用）
  //    _.in 数组单次上限 100, getTempFileURL 单次上限 50, 都要分批
  const wrongIds = paper.wrongIds || [];
  let wrongs = [];
  if (wrongIds.length) {
    for (let i = 0; i < wrongIds.length; i += 100) {
      const slice = wrongIds.slice(i, i + 100);
      const r = await db.collection('wrongs').where({ _id: _.in(slice), _openid: openid }).get();
      wrongs.push(...(r.data || []));
    }
    const fids = [...new Set(wrongs.map(w => w.imageFileID).filter(Boolean))];
    const urlMap = {};
    for (let i = 0; i < fids.length; i += 50) {
      const slice = fids.slice(i, i + 50);
      const urlRsp = await cloud.getTempFileURL({ fileList: slice });
      (urlRsp.fileList || []).forEach(x => { urlMap[x.fileID] = x.tempFileURL; });
    }
    wrongs = wrongs.map(w => ({ ...w, imageUrl: w.imageFileID ? (urlMap[w.imageFileID] || '') : '' }));
    // 保持与 wrongIds 顺序一致
    const idx = new Map(wrongIds.map((id, i) => [id, i]));
    wrongs.sort((a, b) => (idx.get(a._id) != null ? idx.get(a._id) : wrongIds.length) - (idx.get(b._id) != null ? idx.get(b._id) : wrongIds.length));
  }

  // 3. 渲染 HTML 并上传前先清同 paper 的旧 HTML（避免孤儿）
  try {
    // eslint-disable-next-line no-unused-vars
    const dir = `papers/${openid}/`;
    // 云存储无原生 list 接口，用数据库阅历：记录上次生成的 fileID 在 paper.exportFileID
    if (paper.exportFileID) {
      await cloud.deleteFile({ fileList: [paper.exportFileID] }).catch(() => {});
    }
  } catch (e) { /* 清理失败不阻断 */ }

  const html = renderHTML(paper, wrongs);
  const ts = Date.now();
  const cloudPath = `papers/${openid}/${paperId}-${ts}.html`;
  const up = await cloud.uploadFile({ cloudPath, fileContent: Buffer.from(html, 'utf8') });
  // P2-1: 不再返公开 tempURL；只返 fileID。
  // 前端用 wx.cloud.downloadFile({ fileID }) 走鉴权下载，云存储规则仅放行 owner。
  // 老调用方若依赖 tempURL，仍可短期 fallback：返 600s tempURL 但只在 ALLOW_TEMP_URL=1 时
  let tempURL = '';
  if (process.env.ALLOW_TEMP_URL === '1') {
    try {
      const tempRsp = await cloud.getTempFileURL({ fileList: [{ fileID: up.fileID, maxAge: 600 }] });
      tempURL = (tempRsp.fileList && tempRsp.fileList[0] && tempRsp.fileList[0].tempFileURL) || '';
    } catch (e) {
      try {
        const tempRsp = await cloud.getTempFileURL({ fileList: [up.fileID] });
        tempURL = (tempRsp.fileList && tempRsp.fileList[0] && tempRsp.fileList[0].tempFileURL) || '';
      } catch (e2) { /* 忽略：前端走 downloadFile */ }
    }
  }

  // 4. 回写 paper.exportFileID（前端通过 downloadFile 鉴权拉取，必须配合云存储读权限=仅创建者）
  try {
    await db.collection('papers').doc(paperId).update({ data: { exportFileID: up.fileID, exportAt: db.serverDate() } });
  } catch (e) { /* 回写失败不影响本次返回 */ }
  return { ok: true, fileID: up.fileID, tempURL, count: wrongs.length, authDownload: true };
};

// 仅供测试：不影响云函数运行时。
exports._renderHTML = renderHTML;
exports._esc = esc;
