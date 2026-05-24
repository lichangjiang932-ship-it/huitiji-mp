Component({
  properties: { visible: { type: Boolean, value: false } },
  data: {
    items: [
      { key: 'main',    name: '汇题辑',     desc: '主功能', iconText: '汇', active: true  },
      { key: 'erase',   name: '试卷擦除', desc: '工具',  icon: 'edit',        active: false },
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
        erase:   '/pages/shoot/shoot?mode=erase',
        compose: '/pages/wrong/wrong?compose=1'
      };
      if (k === 'main') return;
      wx.navigateTo({ url: map[k] });
    }
  }
});
