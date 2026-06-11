/**
 * 公式论文化排版（展示层）：把 format-math 清洗后的「手机纯文本」公式
 * 转成 rich-text HTML，让上下标真正以论文样式渲染：
 *   z^(-1) → z<sup>-1</sup>     e^(-jk/2) → e<sup>-jk/2</sup>
 *   a_n / Σ_(k=0..N-1) → 下标   b0 / a1（单字母+数字系数）→ b<sub>0</sub>
 *
 * 定位：只做「无歧义」的上下标变换，分数/根号等保持原文本（a/b、√(x)），
 * 避免把正文里的斜杠误排成分式。数据库仍存纯文本（云端 prompt 不变），
 * 本模块只在渲染前调用 —— 历史数据同样受益。
 *
 * 输出仅用微信 rich-text 受信节点：sup / sub / br。纯函数，可单测。
 */

function escapeHtml(s) {
  return String(s)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

// 纯文本段处理：HTML 转义 → 系数下标（单字母+数字，b0→b₀，词边界防误伤英文单词）→ 换行
function plainSeg(seg) {
  let t = escapeHtml(seg);
  t = t.replace(/\b([A-Za-z])(\d{1,3})\b/g, '$1<sub>$2</sub>');
  t = t.replace(/\n/g, '<br/>');
  return t;
}

/**
 * 文本 → rich-text HTML 字符串（喂给 <rich-text nodes="{{...}}"/>）。
 * 先把 ^(...) / ^token / _(...) / _token 抽成 sup/sub（内容只转义、不再二次处理），
 * 余下纯文本段走 plainSeg —— 保证上标里的 "n-1" 不会又被系数规则改写。
 */
function toRichText(s) {
  if (typeof s !== 'string' || !s) return '';
  const re = /\^\(([^()]{1,24})\)|\^(-?[A-Za-z0-9]{1,8})|_\(([^()]{1,24})\)|_([A-Za-z0-9]{1,8})/g;
  let out = '';
  let last = 0;
  let m;
  while ((m = re.exec(s)) !== null) {
    out += plainSeg(s.slice(last, m.index));
    if (m[1] != null || m[2] != null) {
      out += '<sup>' + escapeHtml(m[1] != null ? m[1] : m[2]) + '</sup>';
    } else {
      out += '<sub>' + escapeHtml(m[3] != null ? m[3] : m[4]) + '</sub>';
    }
    last = m.index + m[0].length;
  }
  out += plainSeg(s.slice(last));
  return out;
}

function listToRichText(arr) {
  if (!Array.isArray(arr)) return [];
  return arr.map(toRichText);
}

module.exports = { toRichText, listToRichText };
