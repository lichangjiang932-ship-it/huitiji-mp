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

// ===== 参数校验（audit: 路由参数 schema 校验） =====
// 背景：此前只 encodeURIComponent 不校验形状，被篡改/截断的 id 会一路打到云数据库，
// doc(id).get() 抛错后页面停在空白态且无任何提示。
//
// 云 DB 的 _id 与业务 id 都是 URL-safe 的字母数字（含 - _），长度 <= 64。
// 这里只做**形状**校验，不保证存在性——存在性只能由后端回答。
const ID_RE = /^[A-Za-z0-9_-]{1,64}$/;

// id 是否合法形状。空/非字符串/含特殊字符都算非法。
function isValidId(id) {
  return typeof id === 'string' && ID_RE.test(id);
}

// 从页面 onLoad(q) 里取一个必填 id 并校验。
// 返回 { ok: true, id } 或 { ok: false, msg }，由调用方决定提示方式（见 guardId）。
function parseId(q, key) {
  const raw = q && q[key !== undefined ? key : 'id'];
  if (raw === undefined || raw === null || raw === '') {
    return { ok: false, msg: '页面参数缺失' };
  }
  if (!isValidId(String(raw))) {
    return { ok: false, msg: '页面参数无效' };
  }
  return { ok: true, id: String(raw) };
}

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
const searchCamera = () => '/pages/search-camera/search-camera';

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
// settings 从主包下沉到 packageMore（减主包体积）；路径变更只改这里。
const settings = () => '/packageMore/settings/settings';

// ===== 子包: packageHelp =====
const faq = () => '/packageHelp/faq/faq';
const tutorial = () => '/packageHelp/tutorial/tutorial';
const report = () => '/packageHelp/report/report';
const agreement = (type) => '/packageHelp/agreement/agreement' + _q({ type });
const success = (params) => '/packageHelp/success/success' + _q(params);

module.exports = {
  // 参数校验
  isValidId, parseId,
  // 错题/组卷
  wrong, wrongAll, wrongBySubject, wrongCompose, wrongReviewOverdue, wrongNeverPracticed,
  // 详情/拍照
  detail, book, shoot, shootWrong, shootExtract, shootCompose, searchCamera,
  // 工具
  reviewPlan, method, analysis, search, mywrong, papers, printPaper, subjectList, scan, paperAnalysis,
  // VIP/账号
  vip, vipPrivilege, messages, newbook, profileEdit, changeCover, settings,
  // 帮助
  faq, tutorial, report, agreement, success,
};
