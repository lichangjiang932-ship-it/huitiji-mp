/**
 * AI 公式清洗：把模型可能产出的 LaTeX / 数学标记规范成「手机纯文本可读」，
 * 避免 \frac、$、^{ }、_{ } 等在小程序里直接当文字渲染出来像乱码。
 *
 * 纯函数、保守替换：
 *  - 已知命令 → Unicode（π/Σ/×…）；未知命令保留其名（不丢信息）
 *  - 不盲删花括号（保留集合/分段函数的 { }）
 *  云端 prompt 已要求少用 LaTeX，这里是再兜一道，兼顾历史数据。
 */

// LaTeX 命令 → Unicode
const CMD = {
  alpha: 'α', beta: 'β', gamma: 'γ', delta: 'δ', epsilon: 'ε', zeta: 'ζ',
  eta: 'η', theta: 'θ', iota: 'ι', kappa: 'κ', lambda: 'λ', mu: 'μ', nu: 'ν',
  xi: 'ξ', pi: 'π', rho: 'ρ', sigma: 'σ', tau: 'τ', phi: 'φ', chi: 'χ',
  psi: 'ψ', omega: 'ω',
  Gamma: 'Γ', Delta: 'Δ', Theta: 'Θ', Lambda: 'Λ', Xi: 'Ξ', Pi: 'Π',
  Sigma: 'Σ', Phi: 'Φ', Psi: 'Ψ', Omega: 'Ω',
  sum: 'Σ', prod: 'Π', int: '∫', infty: '∞', partial: '∂', nabla: '∇',
  times: '×', cdot: '·', div: '÷', pm: '±', mp: '∓', ast: '*',
  leq: '≤', le: '≤', geq: '≥', ge: '≥', neq: '≠', ne: '≠',
  approx: '≈', equiv: '≡', propto: '∝', sim: '~',
  rightarrow: '→', to: '→', leftarrow: '←', Rightarrow: '⇒', Leftarrow: '⇐',
  in: '∈', notin: '∉', subset: '⊂', subseteq: '⊆', cup: '∪', cap: '∩',
  forall: '∀', exists: '∃', angle: '∠', perp: '⊥', parallel: '∥',
  ldots: '…', cdots: '…', dots: '…', quad: ' ', qquad: '  ',
};

function format(s) {
  if (typeof s !== 'string') return s;
  let t = s;
  // 1) 去公式分隔符 $$ $ \( \) \[ \]
  t = t.replace(/\$\$?/g, '');
  t = t.replace(/\\[()[\]]/g, '');
  // 2) \left \right 去掉
  t = t.replace(/\\(?:left|right)\b/g, '');
  // 3) \frac/\dfrac/\tfrac{a}{b} → (a)/(b)
  t = t.replace(/\\[dt]?frac\s*\{([^{}]*)\}\s*\{([^{}]*)\}/g, '($1)/($2)');
  // 4) \sqrt{x} → √(x)
  t = t.replace(/\\sqrt\s*\{([^{}]*)\}/g, '√($1)');
  // 5) \text/\mathrm/\mathbf/\operatorname{...} → 内容
  t = t.replace(/\\(?:text|mathrm|mathbf|mathit|operatorname)\s*\{([^{}]*)\}/g, '$1');
  // 6) 已知命令 → Unicode；未知命令保留名字（去反斜杠，不丢信息）
  t = t.replace(/\\([a-zA-Z]+)/g, (m, name) => (CMD[name] != null ? CMD[name] : name));
  // 7) ^{...} → ^(...)，_{...} → _(...)（仅转 LaTeX 上下标的花括号，集合 {} 不动）
  t = t.replace(/\^\{([^{}]*)\}/g, '^($1)');
  t = t.replace(/_\{([^{}]*)\}/g, '_($1)');
  // 8) 间隔乘号 a * b → a × b（不要破坏 markdown 粗体 **重点**）
  t = t.replace(/(\S)\s*\*\s*(\S)/g, (m, a, b) => {
    if (m.includes('**')) return m; // 命中 ** 一律保留，避免吞掉 markdown 粗体
    return `${a} × ${b}`;
  });
  // 9) 收敛多余空格（不动换行）
  t = t.replace(/[ \t]{2,}/g, ' ');
  return t;
}

function formatList(arr) {
  if (!Array.isArray(arr)) return arr;
  return arr.map(format);
}

/**
 * 把 AI 多题答案/讲解的一长串切成结构化分段 [{no, text}]，
 * 让前端按题分块渲染（修复"多题挤成一坨、没排版"）。
 *
 * 设计要点（保守，避免误切单题）：
 *  - 只识别两类题号标记：①「第N题[:：]?」  ②「行首或句末后的 N + . ． 、」
 *  - 必须 ≥2 个标记、且编号近似从 1 递增（1,2,3…）才判为多题，
 *    否则原样当单题返回（no=''），防止 "3.14" / 列举编号被误判。
 *  - 切分后每段去掉自身题号前缀（前端单独渲染序号），text 两端 trim。
 *
 * 纯函数；非字符串 / 空串返回 []。
 */
function splitQuestions(s) {
  if (typeof s !== 'string') return [];
  const str = s.trim();
  if (!str) return [];

  // 候选标记：捕获题号数字 + 其在原串的位置。
  // 形态一：第N题[：:、]?
  // 形态二：(行首|换行|句末标点|空白) 之后的 N[.．、] —— 数字后必须是分隔点，
  //         且点后不能紧跟数字（排除 3.14 这种小数）。
  const markers = [];
  const reTi = /第\s*(\d{1,3})\s*题\s*[：:、.]?/g;
  let m;
  while ((m = reTi.exec(str)) !== null) {
    markers.push({ idx: m.index, end: m.index + m[0].length, no: parseInt(m[1], 10) });
  }
  // 形态二：避免和"第N题"重叠，单独扫一遍 N[.．、]
  // 前缀标点类含全/半角冒号/逗号/右括号：AI 常写「解：1. … 2. …」「如下，1. …」「（答案）1. …」，
  // 不含这些会让带引言的多题答案拆不开（教师视角 R4）。(?!\d) 仍护住小数 3.14。
  const reNum = /(?:^|[\n\r。！？!?；;：:，,）)]\s*|\s)(\d{1,3})\s*([.．、])(?!\d)/g;
  while ((m = reNum.exec(str)) !== null) {
    // m[1] 数字，前缀可能含空白/标点；定位数字真正起点
    const numStart = m.index + m[0].indexOf(m[1]);
    markers.push({ idx: numStart, end: numStart + (m[0].length - (numStart - m.index)), no: parseInt(m[1], 10), soft: true });
  }
  if (markers.length < 2) return [{ no: '', text: str }];

  // 去重 + 按位置排序（"第N题"优先于裸数字，位置相同时取硬标记）
  markers.sort((a, b) => a.idx - b.idx || (a.soft === b.soft ? 0 : a.soft ? 1 : -1));
  const dedup = [];
  for (const mk of markers) {
    const prev = dedup[dedup.length - 1];
    if (prev && Math.abs(prev.idx - mk.idx) <= 1) continue; // 同位置只留一个
    dedup.push(mk);
  }

  // 只保留"近似从 1 递增"的连续标记链，防止把句中数字误判进来。
  // 要求：第一个编号是 1，其后每个编号 = 前一个 +1（允许 AI 偶尔跳号？这里从严，连续递增最稳）。
  const chain = [];
  for (const mk of dedup) {
    if (chain.length === 0) {
      if (mk.no === 1) chain.push(mk);
      // 不是从 1 开始就继续找，可能前面有噪声
    } else if (mk.no === chain[chain.length - 1].no + 1) {
      chain.push(mk);
    }
    // 编号不连续的标记丢弃（句中数字 / 乱编号）
  }
  if (chain.length < 2) return [{ no: '', text: str }];

  // 按 chain 切片：每段从本标记的题号末尾到下一个标记起点
  const out = [];
  for (let i = 0; i < chain.length; i++) {
    const cur = chain[i];
    const next = chain[i + 1];
    const text = str.slice(cur.end, next ? next.idx : str.length).trim();
    out.push({ no: String(cur.no), text });
  }
  // 第一个标记前若有引言（如"两道题如下："），并入第一段前面，避免丢信息
  const preamble = str.slice(0, chain[0].idx).trim();
  if (preamble && out.length) out[0].text = (preamble + '\n' + out[0].text).trim();
  return out;
}

module.exports = { format, formatList, splitQuestions };
