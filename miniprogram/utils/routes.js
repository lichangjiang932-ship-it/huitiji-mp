// utils/routes.js: 路由 URL 单源
//
// 历史背景：错题页/组卷/AI 方案等热门入口在 home/method/profile/book/review-plan 至少 3 处复制硬编码字符串，
// 改路径就要追多处（如 2026-05-30 分包重构时 vip/messages/newbook 路径就因为漏改炸过几次）。
//
// 用法：require('utils/routes.js').wrongAll() 直接拿 URL，搭配 wx.navigateTo 用。
// 维度：路径 = 主包 `pages/...` / 子包 `packageHelp/...` `packageTool/...` `packageMore/...`
//      参数 = 通过函数入参拼接，自动 encodeURIComponent 防 URL 注入
//
// 谁该往这加？凡是被 ≥2 个调用方复用、参数固定、路径稳定的；一次性页内跳转不必。

function _q(obj) {
  if (!obj) return '';
  const parts = [];
  for (const k of Object.keys(obj)) {
    const v = obj[k];
    if (v === undefined || v === null || v === '') continue;
    parts.push(encodeURIComponent(k) + '=' + encodeURIComponent(String(v)));
  }
  return parts.length ? '?' + parts.join('&') : '';
}

// ===== 错题 / 组卷 =====
const wrong = (params) => '/pages/wrong/wrong' + _q(params);
const wrongAll = () => wrong();
const wrongBySubject = (subject) => wrong(subject ? { subject } : null);
const wrongCompose = () => wrong({ compose: 1 });
const wrongReviewOverdue = () => wrong({ review: 'overdue' });
const wrongNeverPracticed = () => wrong({ practice: '练习0次' });

// ===== 工具/详情页 =====
const detail = (id, bookId) => '/pages/detail/detail' + _q({ id, bookId });
const book = (id, params) => '/pages/book/book' + _q({ id, ...(params || {}) });
const shoot = (mode, bookId) => '/pages/shoot/shoot' + _q({ mode, bookId });
const shootWrong = (bookId) => shoot('wrong', bookId);
const shootExtract = () => shoot('extract');
const shootCompose = () => shoot('compose');

// ===== 子包: packageTool =====
const reviewPlan = () => '/packageTool/review-plan/review-plan';
const method = () => '/packageTool/method/method';
const analysis = () => '/packageTool/analysis/analysis';
const search = () => '/packageTool/search/search';
const mywrong = () => '/packageTool/mywrong/mywrong';
const papers = () => '/packageTool/papers/papers';
const printPaper = (paperId) => '/packageTool/print/print' + _q({ paperId });
const subjectList = (type, subject) => '/packageTool/subject-list/subject-list' + _q({ type, subject });
const scan = () => '/packageTool/scan/scan';
const paperAnalysis = () => '/packageTool/paper-analysis/paper-analysis';

// ===== 子包: packageMore =====
const vip = () => '/packageMore/vip/vip';
const vipPrivilege = () => '/packageMore/vip-privilege/vip-privilege';
const messages = () => '/packageMore/messages/messages';
const newbook = () => '/packageMore/newbook/newbook';
const profileEdit = () => '/packageMore/profile-edit/profile-edit';
const changeCover = (id, name) => '/packageMore/change-cover/change-cover' + _q({ id, name });

// ===== 子包: packageHelp =====
const faq = () => '/packageHelp/faq/faq';
const tutorial = () => '/packageHelp/tutorial/tutorial';
const report = () => '/packageHelp/report/report';
const agreement = (type) => '/packageHelp/agreement/agreement' + _q({ type });

module.exports = {
  // 错题/组卷
  wrong, wrongAll, wrongBySubject, wrongCompose, wrongReviewOverdue, wrongNeverPracticed,
  // 详情/拍照
  detail, book, shoot, shootWrong, shootExtract, shootCompose,
  // 工具
  reviewPlan, method, analysis, search, mywrong, papers, printPaper, subjectList, scan, paperAnalysis,
  // VIP/账号
  vip, vipPrivilege, messages, newbook, profileEdit, changeCover,
  // 帮助
  faq, tutorial, report, agreement,
};
