// generatePaper v2: 渲染 PDF (而非 HTML), 题目用 AI 提取文本, wx.openDocument 直接预览
// 调用: { paperId } → { ok, fileID, count, authDownload: true }
const cloud = require('wx-server-sdk');
cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV });
const db = cloud.database();
const _ = db.command;
const PDFDocument = require('pdfkit');
const fs = require('fs');
const path = require('path');

// 中文字体文件 (用户需放在 fonts/ 下, 见 fonts/README.md)
const FONT_PATH = path.join(__dirname, 'fonts/NotoSansSC-Regular.ttf');
const FONT_BOLD_PATH = path.join(__dirname, 'fonts/NotoSansSC-Bold.ttf');
const HAS_FONT = fs.existsSync(FONT_PATH);
const HAS_BOLD = fs.existsSync(FONT_BOLD_PATH);

// 拼装题目文字: AI 提取优先, 退化到 title, 都没有则提示用户先 AI 讲题
function getQuestionText(w) {
  if (w.ocrText && String(w.ocrText).trim()) return String(w.ocrText).trim();
  if (w.title && String(w.title).trim()) return String(w.title).trim();
  return '（此题尚未 AI 解析，组卷前请到错题详情页点"AI 讲题"提取题干）';
}

function getAnswerText(w) {
  return w.answer || w.aiAnswer || '';
}

function renderPDF(paper, wrongs) {
  return new Promise((resolve, reject) => {
    try {
      const s = paper.settings || {};
      const size = s.size === 'B5' ? 'B5' : 'A4';
      const cols = Math.max(1, Math.min(3, parseInt(s.cols) || 2));
      const answerPos = s.answerPos || (s.withAnswer === false ? '不显示' : '题后');
      const withScoreLine = s.withScoreLine !== false;
      const title = paper.title || '错题练习卷';

      const doc = new PDFDocument({
        size,
        margins: { top: 50, bottom: 60, left: 40, right: 40 },
        bufferPages: true,
        info: {
          Title: title,
          Author: '汇题辑',
          Subject: '错题练习卷'
        }
      });

      // 注册字体
      if (HAS_FONT) {
        doc.registerFont('zh', FONT_PATH);
        doc.registerFont('zh-bold', HAS_BOLD ? FONT_BOLD_PATH : FONT_PATH);
        doc.font('zh');
      }
      // 没字体时 PDFKit 用 Helvetica, 中文会显示空白方框

      const chunks = [];
      doc.on('data', c => chunks.push(c));
      doc.on('end', () => resolve(Buffer.concat(chunks)));
      doc.on('error', reject);

      const pageWidth = doc.page.width - doc.page.margins.left - doc.page.margins.right;

      // ===== 卷头 =====
      if (HAS_FONT) doc.font('zh-bold');
      doc.fontSize(20).fillColor('#1a1a1a').text(title, { align: 'center' });
      if (HAS_FONT) doc.font('zh');
      doc.fontSize(10).fillColor('#555')
         .text(`姓名：________  得分：________  日期：________  共 ${wrongs.length} 题`,
               { align: 'center' });
      doc.moveDown(0.4);

      if (withScoreLine) {
        const y = doc.y;
        doc.lineWidth(1).strokeColor('#1a1a1a')
           .moveTo(doc.page.margins.left, y)
           .lineTo(doc.page.width - doc.page.margins.right, y)
           .stroke();
        doc.moveDown(0.8);
      }

      // ===== 题目列表 (按 cols 分列) =====
      const colGap = 16;
      const colWidth = (pageWidth - colGap * (cols - 1)) / cols;
      const topY = doc.y;
      const bottomY = doc.page.height - doc.page.margins.bottom;
      let curCol = 0;
      let colY = topY;

      function moveToCol(c) {
        const x = doc.page.margins.left + c * (colWidth + colGap);
        doc.x = x;
        doc.y = colY;
      }

      function newPageReset() {
        doc.addPage();
        curCol = 0;
        colY = doc.page.margins.top;
        moveToCol(0);
      }

      moveToCol(0);

      wrongs.forEach((w, i) => {
        const num = i + 1;
        const qText = getQuestionText(w);
        const meta = [w.subject, w.grade].filter(Boolean).join(' · ');
        const ans = getAnswerText(w);

        // 测算块高
        const blockTopY = doc.y;
        // 题号 + 题文
        if (HAS_FONT) doc.font('zh-bold');
        doc.fontSize(11).fillColor('#1a1a1a')
           .text(`${num}. `, { continued: true });
        if (HAS_FONT) doc.font('zh');
        doc.text(qText, { width: colWidth });

        if (meta) {
          doc.fontSize(8).fillColor('#888').text(meta, { width: colWidth });
        }

        // 作答留白 (2 条虚线)
        doc.moveDown(0.3);
        doc.lineWidth(0.5).strokeColor('#bbb').dash(2, { space: 2 });
        const lineX1 = doc.x, lineX2 = doc.x + colWidth;
        for (let line = 0; line < 3; line++) {
          doc.moveTo(lineX1, doc.y).lineTo(lineX2, doc.y).stroke();
          doc.moveDown(0.7);
        }
        doc.undash();

        // 题后答案
        if (answerPos === '题后' && ans) {
          doc.fontSize(9).fillColor('#2a8d63')
             .text(`【答案】${ans}`, { width: colWidth });
          doc.fillColor('#000');
        }

        doc.moveDown(0.8);

        // 越界处理: 换列, 满列换页
        if (doc.y > bottomY) {
          colY = doc.page.margins.top;
          curCol++;
          if (curCol >= cols) {
            newPageReset();
          } else {
            moveToCol(curCol);
          }
        } else {
          colY = doc.y;
        }
      });

      // ===== 卷末答案 =====
      if (answerPos === '卷末') {
        doc.addPage();
        if (HAS_FONT) doc.font('zh-bold');
        doc.fontSize(16).fillColor('#1a1a1a').text('参考答案', { align: 'center' });
        if (HAS_FONT) doc.font('zh');
        doc.moveDown(0.5);
        wrongs.forEach((w, i) => {
          const ans = getAnswerText(w);
          doc.fontSize(11).fillColor('#333').text(`${i + 1}. ${ans || '—'}`);
        });
      }

      // ===== 每页底部水印 + 页码 =====
      const range = doc.bufferedPageRange();
      for (let p = range.start; p < range.start + range.count; p++) {
        doc.switchToPage(p);
        // 底部水印
        const footerY = doc.page.height - 30;
        if (HAS_FONT) doc.font('zh');
        doc.fontSize(9).fillColor('#999')
           .text('汇题辑 · 复习用 · 非原卷',
                 doc.page.margins.left,
                 footerY,
                 { width: pageWidth, align: 'center' });
        // 页码
        doc.fontSize(8).fillColor('#999')
           .text(`${p + 1} / ${range.count}`,
                 doc.page.margins.left,
                 footerY + 14,
                 { width: pageWidth, align: 'center' });
      }

      doc.end();
    } catch (e) {
      reject(e);
    }
  });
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
  if (paper._openid !== openid) return { ok: false, code: 'permission_denied', msg: '无权限' };

  // 2. 拉错题正文 (含 ocrText / answer / aiAnswer 字段)
  const wrongIds = paper.wrongIds || [];
  let wrongs = [];
  if (wrongIds.length) {
    for (let i = 0; i < wrongIds.length; i += 100) {
      const slice = wrongIds.slice(i, i + 100);
      const r = await db.collection('wrongs')
        .where({ _id: _.in(slice), _openid: openid })
        .field({
          _id: true, title: true, subject: true, grade: true,
          ocrText: true, answer: true, aiAnswer: true, source: true
        })
        .get();
      wrongs.push(...(r.data || []));
    }
    // 保持与 wrongIds 顺序一致
    const idx = new Map(wrongIds.map((id, i) => [id, i]));
    wrongs.sort((a, b) =>
      (idx.get(a._id) != null ? idx.get(a._id) : wrongIds.length) -
      (idx.get(b._id) != null ? idx.get(b._id) : wrongIds.length)
    );
  }

  // 3. 清旧 PDF
  if (paper.exportFileID) {
    await cloud.deleteFile({ fileList: [paper.exportFileID] }).catch(() => {});
  }

  // 4. 渲染 PDF
  let pdfBuf;
  try {
    pdfBuf = await renderPDF(paper, wrongs);
  } catch (e) {
    return { ok: false, code: 'pdf_render_failed', msg: 'PDF 生成失败: ' + (e && e.message || e) };
  }

  // 5. 上传云存储
  const ts = Date.now();
  const cloudPath = `papers/${openid}/${paperId}-${ts}.pdf`;
  let up;
  try {
    up = await cloud.uploadFile({ cloudPath, fileContent: pdfBuf });
  } catch (e) {
    return { ok: false, code: 'upload_failed', msg: '上传失败: ' + (e && e.message || e) };
  }

  // 6. 回写 paper.exportFileID
  try {
    await db.collection('papers').doc(paperId).update({
      data: { exportFileID: up.fileID, exportAt: db.serverDate(), exportFormat: 'pdf' }
    });
  } catch (e) { /* 回写失败不阻断本次返回 */ }

  return {
    ok: true,
    fileID: up.fileID,
    count: wrongs.length,
    authDownload: true,
    fontMissing: !HAS_FONT
  };
};
