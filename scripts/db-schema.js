'use strict';

const COLLECTIONS = [
  'error_log',
  'rate_limit',
  'papers_quota',
  'vipOrders',
  'ai_quota',
  'consent_tombstones'
];

const INDEXES = [
  ['wrongs',       'idx_grade_subject_time',  [{ name: '_openid', direction: '1' }, { name: 'grade', direction: '1' }, { name: 'subject', direction: '1' }, { name: 'createdAt', direction: '-1' }]],
  ['wrongs',       'idx_grade_book_time',     [{ name: '_openid', direction: '1' }, { name: 'grade', direction: '1' }, { name: 'bookId', direction: '1' }, { name: 'createdAt', direction: '-1' }]],
  ['wrongs',       'idx_book_time',           [{ name: '_openid', direction: '1' }, { name: 'bookId', direction: '1' }, { name: 'createdAt', direction: '-1' }]],
  ['wrongs',       'idx_subject_time',        [{ name: '_openid', direction: '1' }, { name: 'subject', direction: '1' }, { name: 'createdAt', direction: '-1' }]],
  ['wrongs',       'idx_grade_base_time',     [{ name: '_openid', direction: '1' }, { name: 'gradeBase', direction: '1' }, { name: 'createdAt', direction: '-1' }]],
  ['wrongs',       'idx_last_practice',       [{ name: '_openid', direction: '1' }, { name: 'lastPracticeAt', direction: '-1' }]],
  ['wrongs',       'idx_id_owner',            [{ name: '_id', direction: '1' }, { name: '_openid', direction: '1' }]],
  ['books',        'idx_grade_sort_time',     [{ name: '_openid', direction: '1' }, { name: 'grade', direction: '1' }, { name: 'sort', direction: '1' }, { name: 'createdAt', direction: '-1' }]],
  ['books',        'idx_name',                [{ name: '_openid', direction: '1' }, { name: 'name', direction: '1' }]],
  ['papers',       'idx_grade_time',          [{ name: '_openid', direction: '1' }, { name: 'grade', direction: '1' }, { name: 'createdAt', direction: '-1' }]],
  ['papers',       'idx_subject_time',        [{ name: '_openid', direction: '1' }, { name: 'subject', direction: '1' }, { name: 'createdAt', direction: '-1' }]],
  ['papers',       'idx_id_owner',            [{ name: '_id', direction: '1' }, { name: '_openid', direction: '1' }]],
  ['messages',     'idx_read_time',           [{ name: '_openid', direction: '1' }, { name: 'read', direction: '1' }, { name: 'createdAt', direction: '-1' }]],
  ['users',        'idx_openid_unique',       [{ name: '_openid', direction: '1' }], true],
  ['vipOrders',    'idx_status_time',         [{ name: '_openid', direction: '1' }, { name: 'status', direction: '1' }, { name: 'createdAt', direction: '-1' }]],
  ['ai_quota',     'idx_date_unique',         [{ name: '_openid', direction: '1' }, { name: 'date', direction: '1' }], true],
  ['error_log',    'idx_openid_time',         [{ name: '_openid', direction: '1' }, { name: 'at', direction: '-1' }]],
  ['error_log',    'idx_type_time',           [{ name: 'type', direction: '1' }, { name: 'at', direction: '-1' }]],
  ['papers_quota', 'idx_openid_unique',       [{ name: '_openid', direction: '1' }], true],
  ['consent_tombstones', 'idx_openid_unique', [{ name: '_openid', direction: '1' }], true]
];

module.exports = { COLLECTIONS, INDEXES };
