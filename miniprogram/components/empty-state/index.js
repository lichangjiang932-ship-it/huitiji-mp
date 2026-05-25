// components/empty-state/index.js
// 通用空状态组件
// props:
//   icon: 'mascot' | 'bell' | 'search' | ...  对应 icon-xxx
//   tip: 主提示文案（必填）
//   action: 按钮文案（可空 = 不显示按钮）
//   actionType: 'primary' | 'ghost'（默认 primary）
// events:
//   tap-action: 点按钮触发
Component({
  options: { multipleSlots: true, addGlobalClass: true },
  properties: {
    icon: { type: String, value: 'mascot' },
    tip: { type: String, value: '' },
    action: { type: String, value: '' },
    actionType: { type: String, value: 'primary' }
  },
  methods: {
    onAction() { this.triggerEvent('tap-action'); }
  }
});
