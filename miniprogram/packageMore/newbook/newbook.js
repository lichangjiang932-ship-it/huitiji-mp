const C = require('../../utils/cloud.js');
const G = require('../../utils/grade-state.js');
const { SUBJECTS } = require('../../utils/constants.js');
// cover-presets 只被 packageMore 两页使用，故随分包放（主包不背未使用 JS，过体积审计）
const Covers = require('../cover-presets.js');
const { defaultCoverIndex } = require('../../utils/cloud-assets.js');
const Log = require('../../utils/log.js');
const Access = require('../../utils/access.js');

Page({
  data: {
    name: '',
    // 学科列表带 selected flag (WXML indexOf 在某些场景不重渲, 直接维护带 flag 的列表)
    subjectList: SUBJECTS.map(s => ({ name: s, selected: false })),
    // 5 张预设图 + 1 个上传占位 (packageMore/cover-presets.js 统一)
    covers: [...Covers.IMG_COVERS, Covers.UPLOAD_PLACEHOLDER],
    // 默认选中「错题本默认封面」那张（cloud-assets 单源）；找不到/预设未配置时回退第一张或 ''，不悬空
    pickedCover: (Covers.IMG_COVERS[defaultCoverIndex()] || Covers.IMG_COVERS[0] || {}).id || '',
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
    // 签名失败/云不可用不影响建本主流程：保留未签名封面（本地内置图仍可显示）。
    // 原先是裸 await C.ready() 且整个函数无 try，云侧异常会变成未处理的 Promise rejection。
    await C.withCloud(
      async () => {
        const signed = await Covers.signCoverImages(this.data.covers);
        const cur = signed.find(c => c.id === this.data.pickedCover);
        this.setData({
          covers: signed,
          pickedCoverImage: (cur && cur.imageUrl) || ''
        });
      },
      (reason) => { Log.warn('[newbook] 封面签名降级', reason); }
    );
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
    // 全功能 VIP 门禁：建错题本属功能操作（云端 bookOps add 有硬闸）
    if (!Access.ensureAccess()) return;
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
      // callOk：bookOps 业务失败（本子数达上限 papers_over_limit / 限流 / 注销中）返回
      // {ok:false} 而不抛错，用 call() 会照样 toast「已创建」并返回，用户以为建好了。
      await C.callOk('bookOps', {
        op: 'add',
        name: book.name,
        cover: book.cover,
        coverImage: book.coverImage,
        grade: book.grade,
        subjects: book.subjects
      });
      wx.showToast({ title: '已创建' });
      setTimeout(() => wx.navigateBack(), 500);
    } catch (e) {
      // M7: 本地降级 _id（'b'+Date.now()）上线后无法与云端记录匹配，会漫延脏数据。
      // 直接报错让用户重试，不写本地 storage。
      Log.warn('[newbook] 创建失败，不本地降级:', e && (e.errMsg || e.message));
      this.setData({ saving: false });
      wx.showToast({ title: '网络异常，请稍后重试', icon: 'none' });
    }
  },

  // —— 排序弹层 ——
  async openSort() {
    let list = [];
    try {
      await C.ready();
      list = await C.getAll(C.db().collection('books').orderBy('sort','asc'), 500);
    } catch (e) {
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
    let localOnly = false;
    try {
      const rsp = await C.call('bookOps', { op: 'reorder', order });
      // 业务失败（限流等）返回 {ok:false} 而不抛错：主动抛出，统一走下面的本地降级，
      // 避免「云端没排、toast 说已保存」。排序非关键数据，降级可接受但要如实告知。
      if (!rsp || rsp.ok !== true) throw new Error((rsp && rsp.msg) || 'reorder_failed');
    } catch (e) {
      Log.warn('[newbook] reorder 云端失败，仅本地排序', e);
      localOnly = true;
      const local = wx.getStorageSync('books') || [];
      const idxMap = new Map(order.map((id, i) => [id, i]));
      local.forEach(b => { if (idxMap.has(b._id)) b.sort = idxMap.get(b._id); });
      local.sort((a, b) => (a.sort || 0) - (b.sort || 0));
      wx.setStorageSync('books', local);
    }
    wx.hideLoading();
    wx.showToast({ title: localOnly ? '仅本机生效，联网后请重试' : '已保存', icon: localOnly ? 'none' : 'success' });
    this.setData({ sortVisible: false });
  }
});
