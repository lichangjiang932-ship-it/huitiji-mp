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
  ai_sig_unconfigured: 'AI 讲题服务暂未配置完成，请稍后再试',
  papers_over_limit:   '组卷数量已达上限',
  compose_over_limit:  '今日组卷次数已达上限（50 次/天）',
  render_over_limit:   '今日试卷生成次数已达上限，明天再来',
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
  invalid_plan:        '订单信息异常，请联系客服处理',
  delete_incomplete:   '注销未完成，请重新发起（已删除的数据不会恢复）',
  no_valid_field:      '没有可更新的字段',
  no_wrongs:           '还没有错题，先去收集几道再来',

  // 输入校验
  missing_param:       '参数缺失，请重新操作',
  invalid_param:       '参数不合法',
  not_found:           '找不到这条记录',
  book_not_found:      '错题本不存在',
  book_deleting:       '错题本正在删除，请稍后再试',
  book_delete_failed:  '错题本暂时删不掉，请稍后重试',
  book_cleanup_failed: '错题归档未完成，请重试删除',
  book_cleanup_incomplete: '错题较多，请再次重试删除',
  db_unavailable:      '服务暂时不可用，请稍后重试',

  // 外部依赖
  ai_not_configured:   'AI 讲题未配置，请联系管理员',
  vision_not_configured: 'DeepSeek 视觉模型未配置，请联系管理员',
  ai_vision_unsupported: '当前 DeepSeek 接口未开通图片理解，请检查模型权限',
  ai_model_mismatch: 'DeepSeek 模型配置不正确，请联系管理员',
  solver_not_configured: 'DeepSeek 解题模型未配置，请联系管理员',
  ai_domain_blocked:   'AI 服务域名未授权，请联系管理员',
  ai_timeout:          'AI 思考时间较长，请按提示继续或稍后重试',
  ai_network:          '网络不太稳，连上 WiFi 再试',
  ai_bad_response:     'AI 这次答得不规整，再试一次',
  ai_no_answer:        'AI 这次没给出答案（额度已退回），请换个更清晰的题图重试',
  ai_output_truncated: 'DeepSeek 思考内容过长，请重试或换一张更清晰的题图',
  ai_job_missing:      '题面任务不存在，请重新拍题',
  ai_job_expired:      '题面已过期，请重新拍题',
  ai_job_busy:         'DeepSeek 正在解题，请稍候',
  ai_job_failed:       '这次解题没有完成，请重新拍题',
  ai_job_invalid:      '题面任务校验失败，请重新拍题',
  ai_job_refunded:     '上次的额度已退回，请重新拍题',
  ai_job_save_failed:  '解题结果保存失败，请重试',
  ai_worker_unavailable: 'DeepSeek 工作函数未启动，请检查云函数部署和环境变量',
  ai_worker_timeout_config: 'DeepSeek 云函数仍是 60 秒超时，请在云开发控制台改为 180 秒并开启异步执行',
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
  // -504003：云函数同步调用平台侧 60s 硬超时（与 AI 思考超时 ai_timeout 区分文案，
  // 提示直接重试即可，与 P1-11 审查项对应）
  { match: /-504003/i,                     say: '云端请求超时了，请检查网络后重试' },
  { match: /timeout|timed out/i,           say: CODE_MAP.ai_timeout },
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
