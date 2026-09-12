'use strict';

const COLLECTIONS = [
  // 核心业务集合（小程序端直查 + 云函数读写；新环境必须先有集合，否则建索引会报"集合不存在"）
  'wrongs',
  'books',
  'papers',
  'users',
  'messages',
  'reports',
  // 内部集合（云函数专用：日志 / 限频 / 配额 / 订单 / 注销墓碑）
  'error_log',
  'rate_limit',
  'papers_quota',
  'vipOrders',
  'ai_quota',
  // 历史 AI 临时任务集合：保留用于旧数据清理，新单模型链路不再写入
  'ai_jobs',
  'consent_tombstones',
  // 配额退款幂等占位（_id = refund:<jobId>），带 exp 供 TTL 清理
  'quota_refunds',
  // 共享题库（AI 答案比对验证通过的 Q&A，全员可搜/复用；只存文本）
  'question_bank',
  // 单次试卷分析报告留档（按次付费，每份一条；用户可回看历史）
  'paperAnalyses'
];

// 2026-09 安全收口：这五个集合从「仅创建者可读写」(PRIVATE) 收紧为自定义安全规则——
// 读保留（14 个页面仍用 C.db() 直查本人数据），**写全部关死**。PRIVATE 预设的「创建者
// 可写」会让改造客户端绕过 addWrong 的 msgSecCheck fail-closed、单用户上限与 path-guard
// 直灌脏数据。原先唯一的客户端直写点（print 页把打印设置写进 papers.settings）已改走
// generatePaper 云函数 op=updateSettings。规则由 init-db.js 经 flexdb.ModifySafeRule 下发。
const CLIENT_READ_ONLY_COLLECTIONS = new Set([
  'wrongs',
  'books',
  'papers',
  'messages',
  'reports'
]);

// ModifySafeRule 的 Rule 参数：本人可读，任何人不可写。
// 云函数以管理员身份访问，不受安全规则限制，写路径仍全部走云函数闸门。
const CLIENT_COLLECTION_RULE = { read: 'auth.openid == doc._openid', write: false };

const COLLECTION_ACL = {};
const COLLECTION_SAFE_RULES = {};
COLLECTIONS.forEach(name => {
  if (CLIENT_READ_ONLY_COLLECTIONS.has(name)) {
    COLLECTION_SAFE_RULES[name] = CLIENT_COLLECTION_RULE;
  } else {
    COLLECTION_ACL[name] = 'ADMINONLY';
  }
});

const INDEXES = [
  ['wrongs',       'idx_grade_subject_time',  [{ name: '_openid', direction: '1' }, { name: 'grade', direction: '1' }, { name: 'subject', direction: '1' }, { name: 'createdAt', direction: '-1' }]],
  ['wrongs',       'idx_grade_book_time',     [{ name: '_openid', direction: '1' }, { name: 'grade', direction: '1' }, { name: 'bookId', direction: '1' }, { name: 'createdAt', direction: '-1' }]],
  ['wrongs',       'idx_book_time',           [{ name: '_openid', direction: '1' }, { name: 'bookId', direction: '1' }, { name: 'createdAt', direction: '-1' }]],
  ['wrongs',       'idx_subject_time',        [{ name: '_openid', direction: '1' }, { name: 'subject', direction: '1' }, { name: 'createdAt', direction: '-1' }]],
  ['wrongs',       'idx_grade_base_time',     [{ name: '_openid', direction: '1' }, { name: 'gradeBase', direction: '1' }, { name: 'createdAt', direction: '-1' }]],
  ['wrongs',       'idx_last_practice',       [{ name: '_openid', direction: '1' }, { name: 'lastPracticeAt', direction: '-1' }]],
  ['wrongs',       'idx_id_owner',            [{ name: '_id', direction: '1' }, { name: '_openid', direction: '1' }]],
  // searchWrongs 游标分页 / listMine 计数兜底：正则 OR 走不了索引，但 _openid+createdAt
  // 能让「按 owner 圈定候选 + 倒序取 size 条」保持有序扫描，避免深分页全表 skip。
  ['wrongs',       'idx_owner_time',          [{ name: '_openid', direction: '1' }, { name: 'createdAt', direction: '-1' }]],
  // listMine 正确率兜底的两次 count()：练习过的 / 其中答对的
  ['wrongs',       'idx_practice_correct',    [{ name: '_openid', direction: '1' }, { name: 'lastPracticeAt', direction: '1' }, { name: 'lastCorrect', direction: '1' }]],
  ['books',        'idx_grade_sort_time',     [{ name: '_openid', direction: '1' }, { name: 'grade', direction: '1' }, { name: 'sort', direction: '1' }, { name: 'createdAt', direction: '-1' }]],
  ['books',        'idx_name',                [{ name: '_openid', direction: '1' }, { name: 'name', direction: '1' }]],
  ['papers',       'idx_grade_time',          [{ name: '_openid', direction: '1' }, { name: 'grade', direction: '1' }, { name: 'createdAt', direction: '-1' }]],
  ['papers',       'idx_subject_time',        [{ name: '_openid', direction: '1' }, { name: 'subject', direction: '1' }, { name: 'createdAt', direction: '-1' }]],
  ['papers',       'idx_id_owner',            [{ name: '_id', direction: '1' }, { name: '_openid', direction: '1' }]],
  ['messages',     'idx_read_time',           [{ name: '_openid', direction: '1' }, { name: 'read', direction: '1' }, { name: 'createdAt', direction: '-1' }]],
  ['users',        'idx_openid_unique',       [{ name: '_openid', direction: '1' }], true],
  ['vipOrders',    'idx_status_time',         [{ name: '_openid', direction: '1' }, { name: 'status', direction: '1' }, { name: 'createdAt', direction: '-1' }]],
  ['ai_quota',     'idx_date_unique',         [{ name: '_openid', direction: '1' }, { name: 'date', direction: '1' }], true],
  ['ai_jobs',      'idx_owner_status_time',   [{ name: '_openid', direction: '1' }, { name: 'status', direction: '1' }, { name: 'createdAt', direction: '-1' }]],
  ['ai_jobs',      'idx_owner_expire',        [{ name: '_openid', direction: '1' }, { name: 'expiresAt', direction: '1' }]],
  ['ai_jobs',      'idx_expire',              [{ name: 'expiresAt', direction: '1' }]],
  ['rate_limit',   'idx_expire',              [{ name: 'exp', direction: '1' }]],
  ['quota_refunds', 'idx_expire',             [{ name: 'exp', direction: '1' }]],
  ['quota_refunds', 'idx_openid',             [{ name: '_openid', direction: '1' }]],
  // 卡死 job 清扫：按 status + updatedAt 找 solving 超时的任务
  ['ai_jobs',      'idx_status_updated',      [{ name: 'status', direction: '1' }, { name: 'updatedAt', direction: '1' }]],
  ['error_log',    'idx_openid_time',         [{ name: '_openid', direction: '1' }, { name: 'at', direction: '-1' }]],
  ['error_log',    'idx_type_time',           [{ name: 'type', direction: '1' }, { name: 'at', direction: '-1' }]],
  ['papers_quota', 'idx_openid_unique',       [{ name: '_openid', direction: '1' }], true],
  ['consent_tombstones', 'idx_openid_unique', [{ name: '_openid', direction: '1' }], true],
  // 共享题库：hash 唯一（DB 层去重兜底）+ 列表/搜索排序（学科 → 验证数 → 时间）
  ['question_bank', 'idx_hash_unique',        [{ name: 'hash', direction: '1' }], true],
  ['question_bank', 'idx_subject_rank',       [{ name: 'subject', direction: '1' }, { name: 'verifiedCount', direction: '-1' }, { name: 'createdAt', direction: '-1' }]],
  ['question_bank', 'idx_rank',               [{ name: 'verifiedCount', direction: '-1' }, { name: 'createdAt', direction: '-1' }]],
  // 单次试卷分析：按用户 + 时间倒序列出历史
  ['paperAnalyses', 'idx_openid_time',        [{ name: '_openid', direction: '1' }, { name: 'createdAt', direction: '-1' }]]
];

module.exports = { COLLECTIONS, INDEXES, COLLECTION_ACL, COLLECTION_SAFE_RULES };
