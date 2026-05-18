Component({
  properties: {
    visible: { type: Boolean, value: false }
  },
  data: {
    subjects: ['语文','数学','英语','物理','化学','生物','政治','历史','地理','道德与法治','科学','信息技术','其他'],
    grades: ['一年级','二年级','三年级','四年级','五年级','六年级','七年级','八年级','九年级','高一','高二','高三'],
    terms: ['上学期','下学期'],
    pickedSub: '语文',
    pickedGrade: '一年级',
    pickedTerm: '上学期'
  },
  methods: {
    pickSub(e)   { this.setData({ pickedSub: e.currentTarget.dataset.v }); },
    pickGrade(e) { this.setData({ pickedGrade: e.currentTarget.dataset.v }); },
    pickTerm(e)  { this.setData({ pickedTerm: e.currentTarget.dataset.v }); },
    close() { this.triggerEvent('close'); },
    confirm() {
      this.triggerEvent('pick', {
        subject: this.data.pickedSub,
        grade: this.data.pickedGrade,
        term: this.data.pickedTerm
      });
    }
  }
});
