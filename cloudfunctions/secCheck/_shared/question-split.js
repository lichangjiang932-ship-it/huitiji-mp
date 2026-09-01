// question-split.js: 拆题核心函数（单一真源）
//
// 5 个函数中 4 个在云函数 generatePaper 和前端 print.js 之间字节一致：
//   stripStudentWork / scanQuestionMarkers / sliceByMarkers / splitInlineNumbered
// 第 5 个 splitRecordIntoQuestions 两端实现不同（前端无 explain 字段），各自保留。
//
// 本文件通过 sync 脚本分发到云函数 _shared/，同时手动复制到 miniprogram/packageTool/print/。
// tests/question-split-sync.test.js 守护两份字节一致。
//
// 改本文件后：
//   1. npm run sync（分发到云函数 _shared/）
//   2. 手动复制到 miniprogram/packageTool/print/question-split.js
//   3. npm test

// 剔除早期提取被并入 ocrText 的学生手写解答（如「你的解题过程(部分识别)」）。
// 命中明确的「学生作答」起始标记 → 截断其后全部内容；标记很保守，避免误删正文。
function stripStudentWork(text) {
  const s = String(text || '');
  const i = s.search(/(?:你的|我的|学生)\s*解[题答]|解[题答]过程\s*[（(]\s*部分识别/);
  return (i > 0 ? s.slice(0, i) : s).trim();
}

// 题干里的「题号标记」：① 方括号【N】(N 为 1-4 位)；② 行首/换行后的 N. / N、(裸数字题号)。
// 返回 [{ idx, end, no, kind }]，按出现位置升序。
function scanQuestionMarkers(text) {
  const s = String(text || '');
  const marks = [];
  const reBracket = /【\s*(\d{1,4})\s*】/g;
  let m;
  while ((m = reBracket.exec(s)) !== null) {
    marks.push({ idx: m.index, end: m.index + m[0].length, no: parseInt(m[1], 10), kind: 'bracket' });
  }
  const reNum = /(?:^|\n)\s*(\d{1,3})\s*[.．、](?!\d)/g;
  while ((m = reNum.exec(s)) !== null) {
    const numStart = m.index + m[0].indexOf(m[1]);
    marks.push({ idx: numStart, end: numStart + (m[0].length - (numStart - m.index)), no: parseInt(m[1], 10), kind: 'num' });
  }
  marks.sort((a, b) => a.idx - b.idx);
  return marks;
}

// 把一段带题号标记的长文本按标记切成 [{no, text}]。切不动(标记<2)返回单段 no=''。
function sliceByMarkers(text, marks) {
  const s = String(text || '');
  if (!marks || marks.length < 2) return [{ no: '', text: s.trim() }];
  const out = [];
  for (let i = 0; i < marks.length; i++) {
    const cur = marks[i];
    const next = marks[i + 1];
    const seg = s.slice(cur.end, next ? next.idx : s.length).trim();
    out.push({ no: String(cur.no), text: seg });
  }
  return out;
}

// 答案行内数字链拆段：从 1 递增的连续数字链切段。不足 2 个连续标记 → 整串当一段返回 [str]。
function splitInlineNumbered(text) {
  const s = String(text || '').trim();
  if (!s) return [];
  const re = /(?:^|[\n\r。！？!?；;：:，,）)]\s*|\s)(\d{1,3})\s*[.．、](?!\d)/g;
  const hits = [];
  let m;
  while ((m = re.exec(s)) !== null) {
    hits.push({ idx: m.index + m[0].indexOf(m[1]), end: m.index + m[0].length, no: parseInt(m[1], 10) });
  }
  const chain = [];
  for (const h of hits) {
    if (chain.length === 0) { if (h.no === 1) chain.push(h); }
    else if (h.no === chain[chain.length - 1].no + 1) chain.push(h);
  }
  if (chain.length < 2) return [s];
  const out = [];
  for (let i = 0; i < chain.length; i++) {
    const cur = chain[i];
    const next = chain[i + 1];
    out.push(s.slice(cur.end, next ? next.idx : s.length).trim());
  }
  return out;
}

module.exports = {
  stripStudentWork,
  scanQuestionMarkers,
  sliceByMarkers,
  splitInlineNumbered
};
