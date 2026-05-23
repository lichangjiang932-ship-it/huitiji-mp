// utils/err-msg.js · 把"程序员英语"翻译给孩子家长看
// 用法：
//   import { friendly } from './err-msg.js';
//   wx.showModal({ title: 'AI 失败', content: friendly(e) });

// 后端 enum 反馈码 → 友好文案 (精准匹配 errCode / msg)
const ENUM_MAP = {
  quota_exhausted:    '今日 AI 配额已用完，明天再来',
  quota_busy:         '请求过于频繁，稍后再试',
  rate_limited:       '请求太快了，歇一会再试',
  content_blocked:    '内容包含敏感信息，无法处理',
  papers_over_limit:  '组卷数量已达上限',
  unauthenticated:    '请先登录',
  already_deleting:   '账号注销中，请稍候',
};

const RULES = [
  { match: /timeout|timed out|504003/i,    say: 'AI 算得有点慢，等几秒再试一下吧' },
  { match: /-501007|fail size limit/i,     say: '图片太大了，换张小一点的再试' },
  { match: /image (unsupported|format)/i,  say: '图片格式看不懂，建议用相机直接拍' },
  { match: /-401|unauthor|API.?[Kk]ey/,    say: '云端密钥没配好，请联系管理员' },
  { match: /GUEST_BLOCK|访客身份/i,         say: '账号登录已过期，请重新打开小程序' },
  { match: /OPENID_REQUIRED|云登录未完成/i, say: '登录尚未完成，稍等片刻再试' },
  { match: /-1\s|net\s*err|network|fail.*request|ENOTFOUND|ECONN/i, say: '网络不太稳，连上 WiFi 再试' },
  { match: /quota|rate.?limit|429/i,       say: '今天 AI 调用次数到上限了，明天再试' },
  { match: /file ?[Ii][Dd].*own|无权限|permission/i, say: '这道题不属于当前账号，登一下试试' },
  { match: /JSON.*parse|invalid response/i, say: 'AI 这次答得不规整，再试一次' },
];

function friendly(err) {
  if (err === null || err === undefined || err === '') return '出了点小问题，稍后再试';
  // 1. enum 精准匹配
  if (typeof err === 'object') {
    const code = err.errCode || err.code;
    if (code && ENUM_MAP[code]) return ENUM_MAP[code];
    if (err.msg && ENUM_MAP[err.msg]) return ENUM_MAP[err.msg];
  } else if (typeof err === 'string' && ENUM_MAP[err]) {
    return ENUM_MAP[err];
  }
  const raw = (err && (err.errMsg || err.message || err.msg)) || String(err || '');
  // 2. enum 子串匹配 (err 可能裹在 errMsg 里)
  for (const k in ENUM_MAP) {
    if (raw.indexOf(k) >= 0) return ENUM_MAP[k];
  }
  // 3. 正则
  for (const r of RULES) {
    if (r.match.test(raw)) return r.say;
  }
  // 4. 兜底 (统一文案，不再回吐原始 errMsg)
  return '出了点小问题，稍后再试';
}

module.exports = { friendly };
