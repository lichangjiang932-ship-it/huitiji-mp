// generatePaper v2.1: PDF 渲染 (pdfkit) + 题型分大题分组 + AI 文本优先
// 调用: { paperId } → { ok, fileID, count, authDownload: true }
const cloud = require('wx-server-sdk');
cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV });
const db = cloud.database();
const _ = db.command;
const PDFDocument = require('pdfkit');
const fs = require('fs');
const path = require('path');

// === 题型分组（与远程 HTML 版 contract 一致, 供 tests 取 _groupByType/_TYPE_ORDER）===
const TYPE_ORDER = ['单选','多选','判断','填空','计算','应用','解答','阅读','作文','其他'];
const TYPE_LABELS = { '单选':'单选题','多选':'多选题','判断':'判断题','填空':'填空题','计算':'计算题','应用':'应用题','解答':'解答题','阅读':'阅读题','作文':'作文题','其他':'其他题' };
const CN_NUMS = ['一','二','三','四','五','六','七','八','九','十'];

// 按 TYPE_ORDER 分组, 组内保持 wrongs 原顺序
// 返回 [{type, label, items:[{w, idx, origIdx}]}] —— idx 是全卷连续编号
function groupByType(wrongs) {
  const buckets = new Map();
  TYPE_ORDER.forEach(t => buckets.set(t, []));
  wrongs.forEach((w, i) => {
    const t = (w && w.questionType && TYPE_ORDER.includes(w.questionType)) ? w.questionType : '其他';
    buckets.get(t).push({ w, origIdx: i });
  });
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

// 中文字体 (用户需放在 fonts/ 下, 见 fonts/README.md)
const FONT_PATH = path.join(__dirname, 'fonts/NotoSansSC-Regular.ttf');
const FONT_BOLD_PATH = path.join(__dirname, 'fonts/NotoSansSC-Bold.ttf');
const HAS_FONT = fs.existsSync(FONT_PATH);
const HAS_BOLD = fs.existsSync(FONT_BOLD_PATH);

function getQuestionText(w) {
  if (w.ocrText && String(w.ocrText).trim()) return String(w.ocrText).trim();
  if (w.title && String(w.title).trim()) return String(w.title).trim();
  return '（此题尚未 AI 解析，请到错题详情页点 "AI 讲题" 提取题干）';
}

function getAnswerText(w) {
  return w.aiAnswer || w.answer || '';
}

function renderPDF(paper, wrongs) {
  return new Promise((resolve, reject) => {
    try {
      const s = paper.settings || {};
      const size = s.size === 'B5' ? 'B5' : 'A4';
      const answerPos = s.answerPos || (s.withAnswer === false ? '不显示' : '题后');
      const withScoreLine = s.withScoreLine !== false;
      const withExplain = s.withExplain === true;
      // 默认开启按题型分大题（本轮新功能默认体验）
      const groupOn = s.groupByType !== false;
      const title = paper.title || '错题练习卷';

      const doc = new PDFDocument({
        size,
        margins: { top: 50, bottom: 60, left: 40, right: 40 },
        bufferPages: true,
        info: { Title: title, Author: '汇题辑', Subject: '错题练习卷' }
      });

      if (HAS_FONT) {
        doc.registerFont('zh', FONT_PATH);
        doc.registerFont('zh-bold', HAS_BOLD ? FONT_BOLD_PATH : FONT_PATH);
        doc.font('zh');
      }

      const chunks = [];
      doc.on('data', c => chunks.push(c));
      doc.on('end', () => resolve(Buffer.concat(chunks)));
      doc.on('error', reject);

      const pageWidth = doc.page.width - doc.page.margins.left - doc.page.margins.right;
      const setFontReg = () => HAS_FONT && doc.font('zh');
      const setFontBold = () => HAS_FONT && doc.font('zh-bold');

      // ===== 卷头 =====
      setFontBold();
      doc.fontSize(20).fillColor('#1a1a1a').text(title, { align: 'center' });
      setFontReg();
      doc.fontSize(9).fillColor('#888').text('（汇题辑 · 复习用 · 非原卷）', { align: 'center' });
      doc.moveDown(0.4);

      doc.fontSize(10).fillColor('#333')
         .text(`姓名：________  班级：______  得分：______  日期：______  共 ${wrongs.length} 题`,
               { align: 'center' });
      doc.moveDown(0.3);

      if (withScoreLine) {
        const y = doc.y;
        doc.lineWidth(1).strokeColor('#1a1a1a')
           .moveTo(doc.page.margins.left, y)
           .lineTo(doc.page.width - doc.page.margins.right, y)
           .stroke();
        doc.moveDown(0.3);
      }
      doc.fontSize(9).fillColor('#888')
         .text('注意事项：请认真阅读题目，在题下横线上作答。保持卷面整洁，字迹清楚。');
      doc.moveDown(0.6);

      const bottomY = doc.page.height - doc.page.margins.bottom;

      function renderOneQ(w, idx) {
        const qText = getQuestionText(w);
        const meta = [w.subject, w.grade].filter(Boolean).join(' · ');
        const ans = getAnswerText(w);

        setFontBold();
        doc.fontSize(11).fillColor('#1a1a1a').text(`${idx}. `, { continued: true });
        setFontReg();
        doc.text(qText, { width: pageWidth });
        if (meta) {
          doc.fontSize(8).fillColor('#888').text(meta, { width: pageWidth });
        }
        // 作答留白
        doc.moveDown(0.3);
        doc.lineWidth(0.5).strokeColor('#bbb').dash(2, { space: 2 });
        const lineX1 = doc.x, lineX2 = doc.x + pageWidth;
        for (let line = 0; line < 4; line++) {
          doc.moveTo(lineX1, doc.y).lineTo(lineX2, doc.y).stroke();
          doc.moveDown(0.7);
        }
        doc.undash();
        if (answerPos === '题后' && ans) {
          doc.fontSize(9).fillColor('#2a8d63').text(`【答案】${ans}`, { width: pageWidth });
          doc.fillColor('#000');
        }
        doc.moveDown(0.7);
      }

      // ===== 题目区: 按题型分大题 =====
      let groups;
      if (groupOn && wrongs.length) {
        groups = groupByType(wrongs);
        groups.forEach((g, gi) => {
          const cn = CN_NUMS[gi] || String(gi + 1);
          if (doc.y > bottomY - 80) doc.addPage();
          setFontBold();
          doc.fontSize(13).fillColor('#1a1a1a')
             .text(`${cn}、${g.label}（共 ${g.items.length} 题）`);
          setFontReg();
          doc.moveDown(0.3);
          g.items.forEach(({ w, idx }) => {
            if (doc.y > bottomY - 100) doc.addPage();
            renderOneQ(w, idx);
          });
          doc.moveDown(0.4);
        });
      } else {
        wrongs.forEach((w, i) => {
          if (doc.y > bottomY - 100) doc.addPage();
          renderOneQ(w, i + 1);
        });
      }

      // ===== 卷末答案 / 解析 (同样分组) =====
      if (answerPos === '卷末' || withExplain) {
        doc.addPage();
        setFontBold();
        doc.fontSize(16).fillColor('#1a1a1a')
           .text(withExplain ? '参考答案与解析' : '参考答案', { align: 'center' });
        setFontReg();
        doc.moveDown(0.5);

        function renderAnsLine(w, idx) {
          const ans = getAnswerText(w);
          doc.fontSize(11).fillColor('#333').text(`${idx}. ${ans || '—'}`);
          if (withExplain && w.aiExplain) {
            doc.fontSize(10).fillColor('#666')
               .text(`   【解析】${w.aiExplain}`, { width: pageWidth });
          }
          if (withExplain && w.aiSteps && w.aiSteps.length) {
            doc.fontSize(10).fillColor('#666').text('   【步骤】');
            w.aiSteps.forEach((st, k) => {
              doc.fontSize(10).text(`     ${k + 1}) ${st}`, { width: pageWidth });
            });
          }
          doc.fillColor('#000');
          doc.moveDown(0.4);
        }

        if (groupOn && wrongs.length) {
          const grps = groups || groupByType(wrongs);
          grps.forEach((g, gi) => {
            const cn = CN_NUMS[gi] || String(gi + 1);
            if (doc.y > bottomY - 60) doc.addPage();
            setFontBold();
            doc.fontSize(12).fillColor('#1a1a1a').text(`${cn}、${g.label}`);
            setFontReg();
            doc.moveDown(0.2);
            g.items.forEach(({ w, idx }) => {
              if (doc.y > bottomY - 40) doc.addPage();
              renderAnsLine(w, idx);
            });
            doc.moveDown(0.4);
          });
        } else {
          wrongs.forEach((w, i) => {
            if (doc.y > bottomY - 40) doc.addPage();
            renderAnsLine(w, i + 1);
          });
        }
      }

      // ===== 每页底部水印 + 页码 =====
      const range = doc.bufferedPageRange();
      for (let p = range.start; p < range.start + range.count; p++) {
        doc.switchToPage(p);
        const footerY = doc.page.height - 30;
        setFontReg();
        doc.fontSize(9).fillColor('#999')
           .text('汇题辑 · 复习用 · 非原卷',
                 doc.page.margins.left, footerY,
                 { width: pageWidth, align: 'center' });
        doc.fontSize(8).fillColor('#999')
           .text(`${p + 1} / ${range.count}`,
                 doc.page.margins.left, footerY + 14,
                 { width: pageWidth, align: 'center' });
      }

      doc.end();
    } catch (e) {
      reject(e);
    }
  });
}
exports._renderPDF = renderPDF;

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

  // 2. 拉错题 (含 ocrText / aiAnswer / aiExplain / aiSteps / questionType)
  const wrongIds = paper.wrongIds || [];
  let wrongs = [];
  if (wrongIds.length) {
    for (let i = 0; i < wrongIds.length; i += 100) {
      const slice = wrongIds.slice(i, i + 100);
      const r = await db.collection('wrongs')
        .where({ _id: _.in(slice), _openid: openid })
        .field({
          _id: true, title: true, subject: true, grade: true,
          ocrText: true, answer: true, aiAnswer: true,
          aiExplain: true, aiSteps: true,
          questionType: true, source: true
        })
        .get();
      wrongs.push(...(r.data || []));
    }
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
  } catch (e) { /* 回写失败不阻断 */ }

  return {
    ok: true,
    fileID: up.fileID,
    count: wrongs.length,
    authDownload: true,
    fontMissing: !HAS_FONT
  };
};
