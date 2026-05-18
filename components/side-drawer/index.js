Component({
  properties: { visible: { type: Boolean, value: false } },
  data: {
    items: [
      { key: 'main',    name: '布抄',     desc: '主功能', icon: '布', active: true  },
      { key: 'mini',    name: '布抄 小布', desc: '助手',  icon: '小', active: false },
      { key: 'erase',   name: '试卷擦除', desc: '工具',  icon: '✎',  active: false },
      { key: 'compose', name: '错题组卷', desc: '工具',  icon: '⊟',  active: false }
    ]
  },
  methods: {
    close() { this.triggerEvent('close'); },
    tap(e) {
      const k = e.currentTarget.dataset.k;
      if (k !== 'main') wx.showToast({ title: 'A 档暂未实现', icon: 'none' });
      this.triggerEvent('close');
    }
  }
});
