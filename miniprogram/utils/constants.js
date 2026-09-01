// constants.js: 前端 SUBJECTS / GRADES / TERMS 单一来源
//
// 与云函数侧 cloudfunctions/common/lib/constants.js 保持一致。
// 修改此文件请同步检查那边。

const SUBJECTS = ['语文','数学','英语','物理','化学','生物','政治','历史','地理','信息技术','其他'];

const GRADES = [
  '一年级','二年级','三年级','四年级','五年级','六年级',
  '七年级','八年级','九年级',
  '高一','高二','高三',
  '大一','大二','大三','大四',
  '考研','考公务员','考教师证','司法考试','注册会计师',
  '其他'
];

const TERMS = ['上学期', '下学期'];

// 题目业务来源（录题保存时可选；区别于 wrongs.source 的技术录入方式「框选/跨页」）
const SOURCES = ['课堂作业', '课外班', '考试', '教辅资料', '其他'];

// 考试/测验类型（录题保存时可选）
const EXAM_TYPES = ['期中', '期末', '月考', '小测', '课后作业'];

// 题型 10 类（前端 detail/book 筛选用；云函数侧 common/lib/constants.js 同源）
const QUESTION_TYPES = ['单选','多选','判断','填空','计算','应用','解答','阅读','作文','其他'];

// 当前学年字符串，如「2025-2026」：9 月起算新学年。录题时自动带入，无需用户选。
function currentSchoolYear(d) {
  const now = d || new Date();
  const y = now.getFullYear();
  return now.getMonth() >= 8 ? `${y}-${y + 1}` : `${y - 1}-${y}`;
}

// 大学/考试类年级：不需要"上/下学期"维度
// audit-67 H16: 真源在 utils/grade.js，这里仅 re-export 保留向后兼容
// （subject-picker 等历史调用方仍从 constants 引入 NO_TERM_GRADES）
const { NO_TERM_GRADES } = require('./grade.js');

// "全部"前缀变体，给筛选下拉用
const SUBJECTS_ALL = ['全部科目', ...SUBJECTS];

// 错题列表本地 cap：wrong.js refresh() 的 getAll 第三参 + raw.length 阈值提示同用一个数。
const LIST_CAP = 500;

module.exports = { SUBJECTS, GRADES, TERMS, SOURCES, EXAM_TYPES, QUESTION_TYPES, currentSchoolYear, NO_TERM_GRADES, SUBJECTS_ALL, LIST_CAP };
