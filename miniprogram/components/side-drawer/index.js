Component({
  properties: { visible: { type: Boolean, value: false } },
  data: {
    items: [
      { key: 'main',    name: '汇题辑',     desc: '主功能', iconText: '汇', active: true  },
      { key: 'extract', name: '试题提取', desc: '工具',  icon: 'edit',        active: false },
      { key: 'compose', name: '错题组卷', desc: '工具',  icon: 'paper-stack', active: false }
    ]
  },
  methods: {
    close() { this.triggerEvent('close'); },
    tap(e) {
      const k = e.currentTarget.dataset.k;
      this.triggerEvent('close');
      const map = {
        main:    '/pages/home/home',
        extract: '/pages/shoot/shoot?mode=extract',
        compose: '/pages/wrong/wrong?compose=1'
      };
      if (k === 'main') return;
      wx.navigateTo({ url: map[k] });
    }
  }
});
