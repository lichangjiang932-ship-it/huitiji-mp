const C = require('../../utils/cloud.js');
const G = require('../../utils/grade-state.js');
const { SUBJECTS } = require('../../utils/constants.js');
const Covers = require('../../utils/cover-presets.js');
const Log = require('../../utils/log.js');

Page({
  data: {
    name: '',
    // 学科列表带 selected flag (WXML indexOf 在某些场景不重渲, 直接维护带 flag 的列表)
    subjectList: SUBJECTS.map(s => ({ name: s, selected: false })),
    // 5 张预设图 + 1 个上传占位 (utils/cover-presets.js 统一)
    covers: [...Covers.IMG_COVERS, Covers.UPLOAD_PLACEHOLDER],
    pickedCover: 'img1',
    pickedCoverImage: '',  // _signCoverImages 跑完才填; 避免初始用 cloud:// 直绑撞 500
    saving: false,

    // 排序弹层
    sortVisible: false,
    sortList: []
  },

  onLoad() {
    // 批量把图片封面的 cloud:// fileID 签成 https tempURL, 给 <image> 用
    this._signCoverImages();
  },

  async _signCoverImages() {
    await C.ready();
    const signed = await Covers.signCoverImages(this.data.covers);
    const cur = signed.find(c => c.id === this.data.pickedCover);
    this.setData({
      covers: signed,
      pickedCoverImage: (cur && cur.imageUrl) || ''
    });
  },

  async tryUploadCustom() {
    try {
      wx.showLoading({ title: '上传中...', mask: true });
      const { fileID, tempURL } = await Covers.uploadCustomCover();
      wx.hideLoading();
      // 把 'upload' 占位换成真实自定义 cover
      const covers = this.data.covers.map(c =>
        c.id === 'upload' ? { id: 'upload', cls: 'img custom', image: fileID, imageUrl: tempURL } : c
      );
      this.setData({
        covers,
        pickedCover: 'upload',
        pickedCoverImage: tempURL
      });
      wx.showToast({ title: '已设为封面' });
    } catch (e) {
      wx.hideLoading();
      Log.warn('[newbook] 上传自定义封面失败:', e && (e.errMsg || e.message));
      wx.showToast({ title: '上传失败', icon: 'none' });
    }
  },

  back()  { wx.navigateBack(); },
  close() { wx.navigateBack(); },
  onName(e) { this.setData({ name: e.detail.value }); },

  toggleSubject(e) {
    const s = e.currentTarget.dataset.s;
    const list = this.data.subjectList.map(it =>
      it.name === s ? { ...it, selected: !it.selected } : it
    );
    this.setData({ subjectList: list });
  },
  pickCover(e) {
    const id = e.currentTarget.dataset.id;
    // upload 占位 (还未真上传) → 触发上传; 已上传过的 'upload' 当普通封面切
    const found = this.data.covers.find(c => c.id === id);
    if (id === 'upload' && !(found && found.image)) {
      this.tryUploadCustom();
      return;
    }
    this.setData({
      pickedCover: id,
      pickedCoverImage: (found && found.imageUrl) || ''
    });
  },

  async finish() {
    if (this.data.saving) return;
    if (!this.data.name || !this.data.name.trim()) {
      wx.showToast({ title: '请输入名称', icon: 'none' }); return;
    }
    const selectedSubjects = this.data.subjectList.filter(it => it.selected).map(it => it.name);
    if (!selectedSubjects.length) {
      wx.showToast({ title: '至少选 1 个学科', icon: 'none' }); return;
    }
    this.setData({ saving: true });
    // 数据库存原始 cloud:// fileID, 渲染时各页用 getTempFileURL 自签
    const picked = this.data.covers.find(c => c.id === this.data.pickedCover);
    const coverImageFileID = (picked && picked.image) || '';
    const book = {
      name: this.data.name.trim(),
      cover: this.data.pickedCover,
      coverImage: coverImageFileID,
      grade: G.filterKey(G.getGrade()),
      subjects: selectedSubjects,
      createdAt: new Date().toISOString()
    };
    try {
      await C.ready();
      await C.call('bookOps', {
        op: 'add',
        name: book.name,
        cover: book.cover,
        coverImage: book.coverImage,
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
      // 小程序端单次 .get() 上限 20；用 getAll 拉全，避免错题本多于 20 本时排序弹层缺本。
      list = await C.getAll(C.db().collection('books').orderBy('sort','asc'), 200);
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
