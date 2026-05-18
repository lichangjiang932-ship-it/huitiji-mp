// components/grade-picker - 分学段年级选择弹层(底部)
// 用法:
//   <grade-picker visible="{{gpVisible}}" current="{{grade}}"
//                 includeAll="{{true}}"
//                 bind:pick="onGradePick" bind:close="onGradeClose"/>
//   - includeAll: true 时在最上加 "不限年级"
//   - 选中后 bind:pick 触发, detail.value = "一年级 上学期" 等
const STAGES = ['小学','中学','高中','大学','其他'];
const GRADE_MAP = {
  '小学': ['一年级 上学期','一年级 下学期','二年级 上学期','二年级 下学期','三年级 上学期','三年级 下学期','四年级 上学期','四年级 下学期','五年级 上学期','五年级 下学期','六年级 上学期','六年级 下学期'],
  '中学': ['七年级 上学期','七年级 下学期','八年级 上学期','八年级 下学期','九年级 上学期','九年级 下学期'],
  '高中': ['高一 上学期','高一 下学期','高二 上学期','高二 下学期','高三 上学期','高三 下学期'],
  '大学': ['大一 上学期','大一 下学期','大二 上学期','大二 下学期','大三 上学期','大三 下学期','大四 上学期','大四 下学期'],
  '其他': ['考研','考公务员','考教师证','司法考试','注册会计师','其他年级']
};

function detectStage(g) {
  if (!g || g === '不限年级' || g === '全部') return '小学';
  for (const k of STAGES) {
    if ((GRADE_MAP[k] || []).indexOf(g) >= 0) return k;
  }
  // 兼容旧数据 "一年级上" "高一下"
  if (/^[一二三四五六]年级/.test(g)) return '小学';
  if (/^[七八九]年级|^初[一二三]/.test(g)) return '中学';
  if (/^高[一二三]/.test(g)) return '高中';
  if (/^大[一二三四]/.test(g)) return '大学';
  if (/^考|^司法|^注册/.test(g)) return '其他';
  return '小学';
}

Component({
  properties: {
    visible:    { type: Boolean, value: false },
    current:    { type: String,  value: '' },
    includeAll: { type: Boolean, value: false }
  },
  data: {
    stages: STAGES,
    gradeMap: GRADE_MAP,
    stage: '小学',
    list: []
  },
  observers: {
    'visible, current, includeAll'(visible, current) {
      if (!visible) return;
      const stage = detectStage(current);
      this.setData({ stage, list: this.buildList(stage) });
    }
  },
  methods: {
    buildList(stage) {
      const arr = GRADE_MAP[stage].slice();
      if (this.data.includeAll && stage !== '其他') arr.unshift('不限年级');
      return arr;
    },
    switchStage(e) {
      const stage = e.currentTarget.dataset.stage;
      this.setData({ stage, list: this.buildList(stage) });
    },
    pick(e) {
      const v = e.currentTarget.dataset.g;
      this.triggerEvent('pick', { value: v });
    },
    close() { this.triggerEvent('close'); },
    noop() {}
  }
});
