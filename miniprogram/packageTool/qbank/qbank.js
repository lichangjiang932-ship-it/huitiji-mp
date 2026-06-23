// packageTool/qbank: 共享题库浏览/搜索（只读）。
// 题目由 aiAnalyzeWrong 在「AI 答案 vs 用户上传答案」比对一致后服务端入库，这里只查。
// 登录即可看（共享资源，不走 VIP 闸）；入库才需要 AI 讲题（VIP/试用）。
const C = require('../../utils/cloud.js');
const { SUBJECTS } = require('../../utils/constants.js');

Page({
  data: {
    keyword: '',
    subject: '全部',
    subjects: ['全部', ...SUBJECTS],
    list: [],
    page: 1,
    hasMore: false,
    loading: false,
    loaded: false,
    expanded: {}   // _id -> 是否展开答案/解析
  },
  onLoad() { this.loadList(true); },
  back() { wx.navigateBack({ fail: () => wx.switchTab({ url: '/pages/home/home', fail: () => {} }) }); },

  onSearchInput(e) {
    this.setData({ keyword: e.detail.value });
    clearTimeout(this._t);
    // 防抖：停顿 350ms 再查，避免每输入一个字就打云端
    this._t = setTimeout(() => this.loadList(true), 350);
  },
  onConfirm() { clearTimeout(this._t); this.loadList(true); },
  clear() { this.setData({ keyword: '' }, () => this.loadList(true)); },
  pickSubject(e) {
    const s = e.currentTarget.dataset.s;
    if (s === this.data.subject) return;
    this.setData({ subject: s }, () => this.loadList(true));
  },

  async loadList(reset) {
    if (this.data.loading) return;
    const page = reset ? 1 : this.data.page + 1;
    this.setData({ loading: true, ...(reset ? { loaded: false } : {}) });
    try {
      await C.ready();
      const kw = (this.data.keyword || '').trim();
      const op = kw ? 'search' : 'list';
      const r = await C.call('questionBank', { op, q: kw, subject: this.data.subject, page, size: 20 });
      const batch = (r && r.list) || [];
      this.setData({
        list: reset ? batch : this.data.list.concat(batch),
        page,
        hasMore: !!(r && r.hasMore),
        loading: false,
        loaded: true
      });
    } catch (e) {
      this.setData({ loading: false, loaded: true });
    }
  },
  onReachBottom() { if (this.data.hasMore) this.loadList(false); },

  toggle(e) {
    const id = e.currentTarget.dataset.id;
    this.setData({ expanded: { ...this.data.expanded, [id]: !this.data.expanded[id] } });
  }
});
