// constants.js: 学科 / 年级 / 学期常量（云函数共享版本）
//
// 前端对应 miniprogram/utils/constants.js，两边要保持一致。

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

// 题型 10 类（aiAnalyzeWrong.normalizeQuestionType / generatePaper.TYPE_ORDER 同源）
const QUESTION_TYPES = ['单选','多选','判断','填空','计算','应用','解答','阅读','作文','其他'];

// audit4-E: 单用户 wrongs 总量上限。
// 估算：日均 10 道 × 3 年 = 10950。10000 留 10% 缓冲；超过基本是脚本灿或 bug 循环写
// addWrong 检查；delWrong 不需要同步（count() 本身实时）。
const MAX_WRONGS_PER_USER = 10000;

module.exports = { SUBJECTS, GRADES, TERMS, QUESTION_TYPES, MAX_WRONGS_PER_USER };
