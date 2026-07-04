const R = require('../../utils/routes.js');
Component({
  properties: { visible: { type: Boolean, value: false } },
  data: {
    items: [
      { key: 'main',    name: '错题匠',     desc: '主功能', iconText: '错', active: true  },
      { key: 'search',  name: '搜索',       desc: '工具',  icon: 'search',     active: false },
      { key: 'extract', name: '快速记录', desc: '工具',  icon: 'edit',        active: false },
      { key: 'compose', name: '错题组卷', desc: '工具',  icon: 'paper-stack', active: false }
    ]
  },
  methods: {
    close() { this.triggerEvent('close'); },
    tap(e) {
      const k = e.currentTarget.dataset.k;
      this.triggerEvent('close');
      if (k === 'main') return;
      const map = {
        search: R.search(),
        extract: R.shootExtract(),
        compose: R.wrongCompose()
      };
      wx.navigateTo({ url: map[k] });
    }
  }
});
