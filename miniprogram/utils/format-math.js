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

module.exports = { format, formatList };
