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
    cols: 2,
    size: 'A4',
    answerPos: '题后',
    withScoreLine: true,
    copies: 1
  },
  methods: {
    setCols(e)   { this.setData({ cols: Number(e.currentTarget.dataset.v) }); },
    setSize(e)   { this.setData({ size: e.currentTarget.dataset.v }); },
    setAnswer(e) { this.setData({ answerPos: e.currentTarget.dataset.v }); },
    toggleScoreLine() { this.setData({ withScoreLine: !this.data.withScoreLine }); },
    onCopiesInput(e) {
      const v = Math.max(1, Math.min(99, Number(e.detail.value) || 1));
      this.setData({ copies: v });
    },
    copiesMinus() { this.setData({ copies: Math.max(1, this.data.copies - 1) }); },
    copiesPlus()  { this.setData({ copies: Math.min(99, this.data.copies + 1) }); },
    close() { this.triggerEvent('close'); },
    confirm() {
      const { cols, size, answerPos, withScoreLine, copies } = this.data;
      this.triggerEvent('confirm', {
        cols, size, answerPos, withScoreLine, copies,
        withAnswer: answerPos !== '不显示'
      });
    },
    noop() {}
  }
});
