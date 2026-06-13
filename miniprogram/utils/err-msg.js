// utils/err-msg.js · 把云函数 code 翻译给孩子家长看
// 用法：
//   const { friendly } = require('../../utils/err-msg.js');
//   wx.showModal({ title: 'AI 失败', content: friendly(e) });
//
// 契约（自 P3-1 起 code-only）：
//   云函数返回 {ok:false, code:'xxx', detail:'中文调试'}
//   - code: 机器可读 enum，前端拿来翻译文案
//   - detail: 中文调试，仅日志用，前端不该展示
//   完整 code 表见 cloudfunctions/SCHEMA.md → ErrorCodes
//
// friendly() 的优先级：
//   1. 直接读 err.code / err.errCode
//   2. wx 框架级错误（errMsg 形如 "fail timeout" / "fail -501007"）走 RULES
//   3. 兜底统一文案，永不回吐原始 detail

// code → 友好文案
const CODE_MAP = {
  // 用户态 / 鉴权
  unauthenticated:     '请先登录',
  guest_blocked:       '账号登录已过期，请重新打开小程序',
  openid_required:     '登录尚未完成，稍等片刻再试',
  already_deleting:    '账号注销中，请稍候',
  account_deleting:    '账号正在注销中，请稍后再试',
  permission_denied:   '这道题不属于当前账号',
  path_not_owned:      '这道题不属于当前账号，登一下试试',

  // 配额 / 限流
  quota_exhausted:     '今日 AI 配额已用完，明天再来',
  quota_busy:          '请求过于频繁，稍后再试',
  rate_limited:        '请求太快了，歇一会再试',
  papers_over_limit:   '组卷数量已达上限',
  compose_over_limit:  '今日组卷次数已达上限（50 次/天）',
  wrongs_over_limit:   '错题数量已达上限（10000 道）',

  // 内容安全
  content_blocked:     '内容包含敏感信息，无法处理',
  image_risky:         '这张图涉及敏感内容，无法处理',
  keyword_too_short:   '搜索关键词太短了',

  // 业务校验
  feature_disabled:    '该功能暂未开放',
  mock_disabled:       '演示模式已关闭',
  vip_required:        '免费试用已结束，开通会员后继续使用全部功能',
  vip_grant_failed:    '权益开通失败，请稍后再试',
  // 虚拟支付（vipOrder 真支付链路）/ 会员门禁
  access_check_failed: '服务繁忙，稍后再试',
  login_failed:        '登录态获取失败，请重试',
  not_paid:            '还没有查到支付结果，到账后会自动开通',
  pay_verify_failed:   '支付校验失败，请稍后重试',
  pay_cancelled:       '已取消支付',
  no_valid_field:      '没有可更新的字段',
  no_wrongs:           '还没有错题，先去收集几道再来',
  ai_consent_required: '小于 14 岁需监护人勾选第三方 AI 授权才能使用',

  // 输入校验
  missing_param:       '参数缺失，请重新操作',
  invalid_param:       '参数不合法',
  not_found:           '找不到这条记录',
  book_not_found:      '错题本不存在',

  // 外部依赖
  ai_not_configured:   'AI 讲题未配置，请联系管理员',
  ai_domain_blocked:   'AI 服务域名未授权，请联系管理员',
  ai_timeout:          'AI 解题超时，已退回今天的额度，请重试',
  ai_network:          '网络不太稳，连上 WiFi 再试',
  ai_bad_response:     'AI 这次答得不规整，再试一次',
  image_too_large:     '图片太大了，换张小一点的再试',
  image_format:        '图片格式看不懂，建议用相机直接拍',
  upload_failed:       '上传失败，请重试',
  download_failed:     '图片下载失败，请重试',
  delete_file_failed:  '文件删除失败，请稍后重试',
  pdf_render_failed:   'PDF 生成失败，请重试或更换试卷设置',
  font_missing:        '字体加载失败，请稍后重试',

  // 兜底
  internal:            '出了点小问题，稍后再试',
  unknown:             '出了点小问题，稍后再试',
};

// wx 框架级 errMsg（无 code）→ 用正则猜
const RULES = [
  { match: /timeout|timed out|504003/i,    say: CODE_MAP.ai_timeout },
  { match: /-501007|fail size limit/i,     say: CODE_MAP.image_too_large },
  { match: /image (unsupported|format)/i,  say: CODE_MAP.image_format },
  { match: /-401|unauthor|API.?[Kk]ey/,    say: 'AI 密钥没配好，请联系管理员' },
  { match: /-1\s|net\s*err|network|fail.*request|ENOTFOUND|ECONN/i, say: CODE_MAP.ai_network },
  { match: /429/i,                          say: CODE_MAP.rate_limited },
];

function friendly(err) {
  if (err === null || err === undefined || err === '') return CODE_MAP.internal;

  // 1. code-first（新契约）
  if (typeof err === 'object') {
    const code = err.errCode || err.code;
    if (code && CODE_MAP[code]) return CODE_MAP[code];
    // 兼容旧版：msg 字段恰好是 enum
    if (err.msg && CODE_MAP[err.msg]) return CODE_MAP[err.msg];
  } else if (typeof err === 'string') {
    if (CODE_MAP[err]) return CODE_MAP[err];
  }

  // 2. wx 框架级 errMsg（无 code）→ 用 RULES 正则归类。
  //    不再对 CODE_MAP 的 key 做子串匹配：那层 fallback 既无法命中正常 wx errMsg
  //    （key 是带下划线的 enum，自然语言里不会出现），又会被恰巧含 enum 串的文本误伤。
  //    code 已在第 1 步按 err.code 精确命中，这里只负责框架级文案。
  const raw = (err && (err.errMsg || err.message)) || (typeof err === 'string' ? err : '');
  if (raw) {
    for (const r of RULES) {
      if (r.match.test(raw)) return r.say;
    }
  }

  // 3. 统一兜底（永不回吐 detail / errMsg 原文）
  return CODE_MAP.internal;
}

module.exports = { friendly, CODE_MAP };
