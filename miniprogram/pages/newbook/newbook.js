const C = require('../../utils/cloud.js');
const G = require('../../utils/grade-state.js');
const { SUBJECTS } = require('../../utils/constants.js');

// newbook 默认勾选 = SUBJECTS 去掉 '信息技术' 和 '其他'。保留主学科为默认。
const DEFAULT_SELECTED = SUBJECTS.filter(s => s !== '信息技术' && s !== '其他');

Page({
  data: {
    name: '',
    selectedSubjects: DEFAULT_SELECTED,
    subjectPool: SUBJECTS,
    covers: [
      { id: 'cream',  cls: 'cream'  },
      { id: 'mint',   cls: 'mint'   },
      { id: 'kraft',  cls: 'kraft'  },
      { id: 'paper',  cls: 'paper'  },
      { id: 'sky',    cls: 'sky'    },
      { id: 'pill',   cls: 'pill'   },
      { id: 'ocean',  cls: 'ocean'  },
      { id: 'leaf',   cls: 'leaf'   }
    ],
    pickedCover: 'cream',
    saving: false,

    // 排序弹层
    sortVisible: false,
    sortList: []
  },

  back()  { wx.navigateBack(); },
  close() { wx.navigateBack(); },
  onName(e) { this.setData({ name: e.detail.value }); },

  addSubject() {
    const remaining = this.data.subjectPool.filter(s => !this.data.selectedSubjects.includes(s));
    if (!remaining.length) { wx.showToast({ title: '已全部添加', icon: 'none' }); return; }
    wx.showActionSheet({
      itemList: remaining,
      success: (r) => this.setData({ selectedSubjects: [...this.data.selectedSubjects, remaining[r.tapIndex]] })
    });
  },
  removeSubject(e) {
    const s = e.currentTarget.dataset.s;
    this.setData({ selectedSubjects: this.data.selectedSubjects.filter(x => x !== s) });
  },
  pickCover(e) { this.setData({ pickedCover: e.currentTarget.dataset.id }); },

  async finish() {
    if (this.data.saving) return;
    if (!this.data.name || !this.data.name.trim()) {
      wx.showToast({ title: '请输入名称', icon: 'none' }); return;
    }
    this.setData({ saving: true });
    const book = {
      name: this.data.name.trim(),
      cover: this.data.pickedCover,
      grade: G.filterKey(G.getGrade()),
      subjects: this.data.selectedSubjects,
      createdAt: new Date().toISOString()
    };
    try {
      await C.ready();
      await C.call('bookOps', {
        op: 'add',
        name: book.name,
        cover: book.cover,
        grade: book.grade,
        subjects: book.subjects
      });
      wx.showToast({ title: '已创建' });
    } catch (e) {
      const books = wx.getStorageSync('books') || [];
      books.push({ _id: 'b' + Date.now(), ...book, sort: books.length });
      wx.setStorageSync('books', books);
      wx.showToast({ title: '已创建（本地）', icon: 'none' });
    }
    setTimeout(() => wx.navigateBack(), 500);
  },

  // —— 排序弹层 ——
  async openSort() {
    let list = [];
    try {
      await C.ready();
      const r = await C.db().collection('books').orderBy('sort','asc').get();
      list = r.data || [];
    } catch (e) {
      // 云端出错 (未开通/超时/集合不存在) → 本地 fallback
      list = (wx.getStorageSync('books') || []).slice();
      list.sort((a, b) => (a.sort || 0) - (b.sort || 0));
    }
    if (!list.length) { wx.showToast({ title: '还没有错题本', icon: 'none' }); return; }
    this.setData({ sortVisible: true, sortList: list });
  },
  closeSort() { this.setData({ sortVisible: false }); },

  moveUp(e) {
    const i = e.currentTarget.dataset.i;
    if (i <= 0) return;
    const list = [...this.data.sortList];
    [list[i-1], list[i]] = [list[i], list[i-1]];
    this.setData({ sortList: list });
  },
  moveDown(e) {
    const i = e.currentTarget.dataset.i;
    const list = [...this.data.sortList];
    if (i >= list.length - 1) return;
    [list[i], list[i+1]] = [list[i+1], list[i]];
    this.setData({ sortList: list });
  },

  async confirmSort() {
    const order = this.data.sortList.map(b => b._id).filter(Boolean);
    if (!order.length) { this.setData({ sortVisible: false }); return; }
    wx.showLoading({ title: '保存中...', mask: true });
    try {
      await C.call('bookOps', { op: 'reorder', order });
    } catch (e) {
      // 本地降级
      const local = wx.getStorageSync('books') || [];
      const idxMap = new Map(order.map((id, i) => [id, i]));
      local.forEach(b => { if (idxMap.has(b._id)) b.sort = idxMap.get(b._id); });
      local.sort((a, b) => (a.sort || 0) - (b.sort || 0));
      wx.setStorageSync('books', local);
    }
    wx.hideLoading();
    wx.showToast({ title: '已保存', icon: 'success' });
    this.setData({ sortVisible: false });
  }
});
