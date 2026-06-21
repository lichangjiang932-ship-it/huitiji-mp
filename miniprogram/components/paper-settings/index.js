// 试卷设置底部弹层
// 用法:
//   <paper-settings visible="{{psVisible}}" count="{{count}}"
//                   bind:confirm="onPsConfirm" bind:close="onPsClose"/>
//   onPsConfirm(e) { e.detail = { cols, size, answerPos, withScoreLine, copies, ... } }
Component({
  properties: {
    visible: { type: Boolean, value: false },
    count:   { type: Number,  value: 0 }
  },
  data: {
    cols: 1, // 默认单列（图为主的卷子单列更清楚、空白更少）
    size: 'A4',
    answerPos: '题后',
    withScoreLine: true,
    // 题目配图：默认开。带图形的题(几何图/函数图象等)会贴去手写后的干净题图；
    // 纯文字题由 generatePaper 的 isTextOnlyQuestion 自动跳过不贴，故开着也不会污染纯文字卷。
    withImage: true,
    copies: 1
  },
  methods: {
    setCols(e)   { this.setData({ cols: Number(e.currentTarget.dataset.v) }); },
    setSize(e)   { this.setData({ size: e.currentTarget.dataset.v }); },
    setAnswer(e) { this.setData({ answerPos: e.currentTarget.dataset.v }); },
    toggleScoreLine() { this.setData({ withScoreLine: !this.data.withScoreLine }); },
    toggleImage() { this.setData({ withImage: !this.data.withImage }); },
    onCopiesInput(e) {
      const v = Math.max(1, Math.min(99, Number(e.detail.value) || 1));
      this.setData({ copies: v });
    },
    copiesMinus() { this.setData({ copies: Math.max(1, this.data.copies - 1) }); },
    copiesPlus()  { this.setData({ copies: Math.min(99, this.data.copies + 1) }); },
    close() { this.triggerEvent('close'); },
    confirm() {
      const { cols, size, answerPos, withScoreLine, withImage, copies } = this.data;
      this.triggerEvent('confirm', {
        cols, size, answerPos, withScoreLine, withImage, copies,
        withAnswer: answerPos !== '不显示'
      });
    },
    noop() {}
  }
});
