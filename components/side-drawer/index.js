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
      this.triggerEvent('close');
      const map = {
        main:    '/pages/home/home',
        mini:    '/pages/mini/mini',
        erase:   '/pages/erase/erase',
        compose: '/pages/compose/compose'
      };
      if (k === 'main') return;
      wx.navigateTo({ url: map[k] });
    }
  }
});
