// utils/err-msg.js · 把"程序员英语"翻译给孩子家长看
// 用法：
//   import { friendly } from './err-msg.js';
//   wx.showModal({ title: 'AI 失败', content: friendly(e) });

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
  const raw = (err && (err.errMsg || err.message || err.msg)) || String(err || '');
  for (const r of RULES) {
    if (r.match.test(raw)) return r.say;
  }
  // 兜底：去掉 wx.cloud.callFunction:fail 这类前缀
  const cleaned = raw.replace(/^[a-zA-Z_.]+:fail\s*/, '').slice(0, 80);
  return cleaned || '出错了，再试一次试试';
}

module.exports = { friendly };
