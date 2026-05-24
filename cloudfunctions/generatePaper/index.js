// generatePaper: 把 paper 渲染成可打印 HTML, 上传云存储, 返回可访问 tempURL
// 调用: { paperId } → { ok, fileID, tempURL }
const cloud = require('wx-server-sdk');
cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV });
const db = cloud.database();
const _ = db.command;

function esc(s) {
  return String(s == null ? '' : s)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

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
  const cols = s.cols || 2;
  const size = s.size || 'A4';
  const answerPos = s.answerPos || (s.withAnswer === false ? '不显示' : '题后');
  const withScoreLine = s.withScoreLine !== false;
  const title = paper.title || '错题练习卷';

  // 题目区
  const qBlocks = wrongs.map((w, i) => {
    const idx = i + 1;
    const meta = [w.subject, w.grade].filter(Boolean).join(' · ');
    const tailAns = answerPos === '题后' && w.answer
      ? `<div class="ans">【答案】${esc(w.answer)}</div>` : '';
    const img = w.imageUrl
      ? `<img class="q-img" src="${escUrl(w.imageUrl)}" />` : '';
    return `
      <div class="q">
        <div class="q-title">${idx}. ${esc(w.title || ('错题 #' + (w._id || w.id)))}</div>
        ${meta ? `<div class="q-meta">${esc(meta)}</div>` : ''}
        ${img}
        <div class="blank"></div>
        <div class="blank"></div>
        ${tailAns}
      </div>`;
  }).join('');

  // 卷末答案
  const tailAnswers = (answerPos === '卷末')
    ? `<div class="page-break"></div>
       <div class="tail">
         <h2>参考答案</h2>
         ${wrongs.map((w, i) => `<div class="tail-line">${i + 1}. ${esc(w.answer || '—')}</div>`).join('')}
       </div>`
    : '';

  return `<!DOCTYPE html>
<html lang="zh-CN">
<head>
<meta charset="utf-8"/>
<title>${esc(title || '错题练习卷')}</title>
<style>
  @page {
    size: ${size};
    margin: 18mm 14mm;
    @bottom-center { content: "汇题辑·复习用·非原卷"; color: #999; font-size: 9pt; }
  }
  body { font-family: -apple-system,BlinkMacSystemFont,"PingFang SC","Microsoft YaHei",sans-serif;
         color: #1a1a1a; font-size: 13pt; line-height: 1.6; position: relative; }
  .wm-watermark {
    position: fixed; inset: 0; pointer-events: none; z-index: 9999;
    overflow: hidden; user-select: none; -webkit-user-select: none;
  }
  .wm-cell {
    position: absolute; transform: translate(-50%,-50%) rotate(-28deg);
    color: rgba(0,0,0,0.10); font-size: 18pt; font-weight: 600;
    white-space: nowrap; pointer-events: none; user-select: none;
    letter-spacing: 1pt;
  }
  /* 题目区也内嵌一层平铺水印，删除外层 wm-watermark 后仍剩 */
  .qs { position: relative; }
  .q { position: relative; }
  .q::before {
    content: "汇题辑·复习用·非原卷";
    position: absolute; inset: 0; pointer-events: none; user-select: none;
    color: rgba(0,0,0,0.06); font-size: 14pt; font-weight: 600;
    display: flex; align-items: center; justify-content: center;
    transform: rotate(-22deg); z-index: 1;
  }
  .q > * { position: relative; z-index: 2; }
  .wm-foot { text-align: center; color: #999; font-size: 9pt; margin-top: 16pt; }
  h1 { font-size: 20pt; text-align: center; margin: 0 0 6pt; }
  .meta { text-align: center; font-size: 10pt; color: #555; }
  .scoreline { border-bottom: 1pt solid #1a1a1a; margin: 6pt 0 14pt; }
  .qs { column-count: ${cols}; column-gap: 14pt; }
  .q { break-inside: avoid; margin-bottom: 12pt; }
  .q-title { font-size: 11pt; margin-bottom: 4pt; }
  .q-meta { font-size: 9pt; color: #888; margin-bottom: 4pt; }
  .q-img { max-width: 100%; max-height: 60mm; display: block; margin: 4pt 0; border: 0.5pt solid #ddd; }
  .blank { border-bottom: 0.5pt dashed #bbb; height: 9pt; margin: 5pt 0; }
  .ans { font-size: 10pt; color: #2a8d63; margin-top: 4pt; }
  .page-break { page-break-before: always; }
  .tail { font-size: 11pt; }
  .tail h2 { font-size: 14pt; text-align: center; }
  .tail-line { padding: 2pt 0; color: #333; }
  @media screen {
    body { max-width: 800px; margin: 24px auto; padding: 0 24px; }
    .hint { background: #fff8d6; padding: 12px 16px; border-left: 4px solid #f0b366;
            margin-bottom: 24px; font-size: 13px; border-radius: 4px; }
  }
  @media print { .hint { display: none; } }
</style>
</head>
<body>
  <div class="hint">浏览器菜单 → 打印（Ctrl/⌘ + P）→ 目标"另存为 PDF"即可下载。设置已按试卷预设：${esc(size)} · ${cols} 列 · 答案${esc(answerPos)}。</div>
  <h1>${esc(title)}</h1>
  <div class="meta">姓名：________ &nbsp; 得分：________ &nbsp; 日期：________ &nbsp; 共 ${wrongs.length} 题</div>
  ${withScoreLine ? '<div class="scoreline"></div>' : ''}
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
