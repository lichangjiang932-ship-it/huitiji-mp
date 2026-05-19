// subject-picker: 学科 + 学段 + 年级/学期 三层选择器
// 触发 pick: { subject, grade, term }
//   - grade: 形如 "高三"
//   - term:  形如 "上学期"
//   - 旧调用方拼接 grade+term -> "高三上学期" 时, 也保留兼容
// subject-picker: 微信原生 picker-view 三列滚轮(学科 / 年级 / 学期)
// 中间高亮线对准的那项就是选中,确认时触发 pick { subject, grade, term }
const GRADES = [
  // 小学
  '一年级','二年级','三年级','四年级','五年级','六年级',
  // 中学（七/八/九年级，与 grade-picker / 教育部口径一致）
  '七年级','八年级','九年级',
  // 高中
  '高一','高二','高三',
  // 大学
  '大一','大二','大三','大四',
  // 升学/职业考试
  '考研','考公务员','考教师证','司法考试','注册会计师','其他'
];
const SUBJECTS = ['语文','数学','英语','物理','化学','生物','政治','历史','地理','信息技术','其他'];
const TERMS = ['上学期','下学期'];
// 这些年级没有"学期"概念,confirm 时学期值会清空
const NO_TERM_GRADES = new Set(['大一','大二','大三','大四','考研','考公务员','考教师证','司法考试','注册会计师','其他']);

Component({
  properties: {
    visible: { type: Boolean, value: false },
    initialSubject: { type: String, value: '' },
    initialGrade:   { type: String, value: '' },
    initialTerm:    { type: String, value: '' }
  },
  data: {
    subjects: SUBJECTS,
    grades: GRADES,
    needTerm: true,
    // [subjectIndex, gradeIndex, termIndex]
    pvValue: [SUBJECTS.indexOf('语文'), GRADES.indexOf('七年级'), 0]
  },
  lifetimes: {
    attached() { this.applyInitials(); }
  },
  observers: {
    'visible': function (v) {
      if (v) this.applyInitials();
    }
  },
  methods: {
    applyInitials() {
      const sub = this.properties.initialSubject || '语文';
      const grade = this.properties.initialGrade || '七年级';
      const term = this.properties.initialTerm || '上学期';
      const si = Math.max(0, SUBJECTS.indexOf(sub));
      const gi = Math.max(0, GRADES.indexOf(grade));
      const ti = Math.max(0, TERMS.indexOf(term));
      this.setData({
        pvValue: [si, gi, ti],
        needTerm: !NO_TERM_GRADES.has(GRADES[gi])
      });
    },
    onPvChange(e) {
      // picker-view 滚动结束触发 → 把当前 value 存下来
      const value = e.detail.value || this.data.pvValue;
      const grade = GRADES[value[1]] || '';
      this.setData({
        pvValue: value,
        needTerm: !NO_TERM_GRADES.has(grade)
      });
    },
    close() { this.triggerEvent('close'); },
    confirm() {
      const [si, gi, ti] = this.data.pvValue;
      const grade = GRADES[gi] || '';
      // 大学 / 考研 / 考公 等没有"学期"语义,直接置空
      const term = (this.data.needTerm && !NO_TERM_GRADES.has(grade))
        ? (TERMS[ti] || '')
        : '';
      this.triggerEvent('pick', {
        subject: SUBJECTS[si] || '',
        grade,
        term
      });
    }
  }
});
