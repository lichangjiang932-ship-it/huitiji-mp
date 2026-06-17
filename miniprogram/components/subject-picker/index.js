// subject-picker: 学科 + 学段 + 年级/学期 三层选择器
// 触发 pick: { subject, grade, term }
//   - grade: 形如 "高三"
//   - term:  形如 "上学期"
//   - 旧调用方拼接 grade+term -> "高三上学期" 时, 也保留兼容
// subject-picker: 微信原生 picker-view 三列滚轮(学科 / 年级 / 学期)
// 中间高亮线对准的那项就是选中,确认时触发 pick { subject, grade, term }
// SUBJECTS/GRADES/TERMS/NO_TERM_GRADES 统一走 utils/constants.js（4.1b 重构）
const { SUBJECTS, GRADES, TERMS, SOURCES, EXAM_TYPES, NO_TERM_GRADES } = require('../../utils/constants.js');

Component({
  properties: {
    visible: { type: Boolean, value: false },
    initialSubject: { type: String, value: '' },
    initialGrade:   { type: String, value: '' },
    initialTerm:    { type: String, value: '' },
    // 是否显示来源/考试类型业务标签（仅录题保存场景传 true；通用调用方默认 false 不污染）
    showMeta:       { type: Boolean, value: false }
  },
  data: {
    subjects: SUBJECTS,
    grades: GRADES,
    sources: SOURCES,
    examTypes: EXAM_TYPES,
    sourceIdx: -1,   // -1 = 未选
    examIdx: -1,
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
    // 来源/考试类型 chip：再点已选项即取消（-1）
    pickSource(e) {
      const i = Number(e.currentTarget.dataset.i);
      this.setData({ sourceIdx: this.data.sourceIdx === i ? -1 : i });
    },
    pickExam(e) {
      const i = Number(e.currentTarget.dataset.i);
      this.setData({ examIdx: this.data.examIdx === i ? -1 : i });
    },
    close() { this.triggerEvent('close'); },
    // sheet 背景的 catch 占位：拦住点击冒泡到遮罩 close（空字符串 catchtap 不生效，必须绑真实方法）
    noop() {},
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
        term,
        // 业务标签：未选为空串。通用调用方不读这两个字段即可，向后兼容。
        sourceType: this.data.sourceIdx >= 0 ? SOURCES[this.data.sourceIdx] : '',
        examType: this.data.examIdx >= 0 ? EXAM_TYPES[this.data.examIdx] : ''
      });
    }
  }
});
