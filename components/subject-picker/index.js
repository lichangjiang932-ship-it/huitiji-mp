// subject-picker: 学科 + 学段 + 年级/学期 三层选择器
// 触发 pick: { subject, grade, term }
//   - grade: 形如 "高三"
//   - term:  形如 "上学期"
//   - 旧调用方拼接 grade+term -> "高三上学期" 时, 也保留兼容
const STAGES = ['小学','中学','高中','大学','其他'];
const GRADE_MAP = {
  '小学': ['一年级','二年级','三年级','四年级','五年级','六年级'],
  '中学': ['七年级','八年级','九年级'],
  '高中': ['高一','高二','高三'],
  '大学': ['大一','大二','大三','大四'],
  '其他': ['考研','考公务员','考教师证','司法考试','注册会计师','其他年级']
};
const SUBJECTS = ['语文','数学','英语','物理','化学','生物','政治','历史','地理','道德与法治','科学','信息技术','其他'];

Component({
  properties: {
    visible: { type: Boolean, value: false }
  },
  data: {
    subjects: SUBJECTS,
    stages: STAGES,
    grades: GRADE_MAP['小学'],
    needTerm: true,
    pickedSub: '语文',
    pickedStage: '小学',
    pickedGrade: '一年级',
    pickedTerm: '上学期'
  },
  methods: {
    pickSub(e) { this.setData({ pickedSub: e.currentTarget.dataset.v }); },
    pickStage(e) {
      const stage = e.currentTarget.dataset.v;
      const grades = GRADE_MAP[stage];
      const needTerm = stage !== '其他';
      const pickedGrade = grades.indexOf(this.data.pickedGrade) >= 0 ? this.data.pickedGrade : grades[0];
      this.setData({
        pickedStage: stage, grades, pickedGrade, needTerm,
        pickedTerm: needTerm ? (this.data.pickedTerm || '上学期') : ''
      });
    },
    pickGrade(e) { this.setData({ pickedGrade: e.currentTarget.dataset.v }); },
    pickTerm(e)  { this.setData({ pickedTerm: e.currentTarget.dataset.v }); },
    close() { this.triggerEvent('close'); },
    confirm() {
      this.triggerEvent('pick', {
        subject: this.data.pickedSub,
        grade:   this.data.pickedGrade,
        term:    this.data.needTerm ? this.data.pickedTerm : ''
      });
    }
  }
});
