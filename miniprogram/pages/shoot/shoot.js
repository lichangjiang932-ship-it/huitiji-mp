const Auth = require('../../utils/auth.js');
const Log = require('../../utils/log.js');
const Draft = require('../preview/helpers/draft.js');
const Access = require('../../utils/access.js');
const R = require('../../utils/routes.js');
const C = require('../../utils/cloud.js');
const G = require('../../utils/grade-state.js');
const { friendly } = require('../../utils/err-msg.js');

Page({
  data: {
    mode: 'wrong',
    pageMode: '整页拍摄',
    cameraAuthed: false,
    ctx: null,
    bookId: '',
    uploading: false,
    multiPages: [],   // 跨页模式下收集的所有页
    lastPage: '',
    // 试题提取：本次会话已拍存张数 + 最近一张缩略图（右下角入口用）
    extractCount: 0,
    lastExtract: '',
    showModeTip: true,  // P5 polish: 首次/切换模式时浮一行说明，2.4s 后自隐
    // 闸门未过时的占位态：'login'=未登录 / 'vip'=试用过期。非空即遮罩展示提示，不初始化相机。
    blocked: false,
    blockReason: ''
  },
  onLoad(q) {
    // 全功能闸门：拍题/提取所有路径都汇聚到本页，未登录 / 试用结束在此统一拦（云端 addWrong 仍有硬闸）。
    // 历史坑：原来失败后用 setTimeout + navigateBack 盲跳，会与闸门弹窗的 switchTab/navigateTo 竞态；
    // 冷启动直接进本页时 navigateBack 还会失败，把用户留在没初始化的相机页 —— 表现为「卡顿闪退」。
    // 现在改为：不初始化相机，置 blocked 展示「请完成登录才能使用相关功能」占位，由弹窗或占位按钮驱动跳转。
    if (!Access.ensureAccess()) {
      let user = {};
      try { user = wx.getStorageSync('user') || {}; } catch (e) { user = {}; }
      this.setData({ blocked: true, blockReason: user.loggedIn ? 'vip' : 'login' });
      return;
    }
    if (q && q.mode) {
      // 向后兼容：老分享链路 mode=erase 映射到 extract
      const m = q.mode === 'erase' ? 'extract' : q.mode;
      this.setData({ mode: m });
    }
    if (q && q.bookId) this.setData({ bookId: q.bookId });
    this.requestCam();
    this._scheduleHideModeTip();
  },
  _scheduleHideModeTip() {
    if (this._modeTipTimer) clearTimeout(this._modeTipTimer);
    // Lens 2 修复: 先 false 再 true 强制重建节点, 否则 2.4s 内重复调用 animation 不重启
    this.setData({ showModeTip: false });
    const applyTip = () => {
      this.setData({ showModeTip: true });
      this._modeTipTimer = setTimeout(() => {
        this.setData({ showModeTip: false });
      }, 2400);
    };
    // wx.nextTick 需基础库 2.7.1+，老版本用 setTimeout(0) 兜底（同 streak.js 模式）
    if (typeof wx.nextTick === 'function') {
      wx.nextTick(applyTip);
    } else {
      setTimeout(applyTip, 0);
    }
  },
  onUnload() {
    if (this._modeTipTimer) clearTimeout(this._modeTipTimer);
    // 离开页面后后台队列继续把已拍的存完，但不再 setData/toast（避免对已销毁页面操作）
    this._unloaded = true;
  },
  async requestCam() {
    const ok = await Auth.request('scope.camera');
    if (ok) {
      this.setData({ cameraAuthed: true });
      this._ctx = wx.createCameraContext();
    }
  },
  camError(e) { Log.warn('cam err', e.detail); },
  noop() {},  // 遮罩兜底吞点击，防止穿透到下方相机/快门
  // navigateBack 在「本页是冷启动入口」时会失败 → 兜底切回首页 tab，避免卡在死页。
  back() {
    wx.navigateBack({ fail: () => wx.switchTab({ url: '/pages/home/home', fail: () => {} }) });
  },
  // 占位遮罩的主按钮：未登录→「我的」页登录；试用过期→开通页。
  gateAction() {
    if (this.data.blockReason === 'vip') {
      wx.navigateTo({ url: R.vip(), fail: () => {} });
    } else {
      wx.switchTab({ url: '/pages/profile/profile', fail: () => {} });
    }
  },

  // 当前年级（'不限年级'/空 → ''，代表不绑定年级，保存的题不被年级筛选隐藏）。
  // 绑定当前年级是为了让「试题提取」本及其题目在用户当前年级视图（首页本子列表 + 本子详情都按年级过滤）里可见。
  _extractGrade() {
    try {
      const g = G.getGrade();
      return (g && !['', '不限年级', '全部'].includes(g)) ? g : '';
    } catch (_) { return ''; }
  },
  // 「试题提取」本幂等创建：bookOps add 按 (name,subject,grade) 三元去重，同年级重复调只复用同一本。
  // 共享在途 Promise：连拍时多张并发入队，只发一次 bookOps，避免重复建本调用。
  // 题目入库后从本子继承 grade，使其在当前年级筛选下可见。
  _ensureExtractBook() {
    const grade = this._extractGrade();
    if (this._extractBookId && this._extractBookGrade === grade) return Promise.resolve(this._extractBookId);
    if (this._ensureBookPromise && this._ensureBookGrade === grade) return this._ensureBookPromise;
    this._ensureBookGrade = grade;
    this._ensureBookPromise = C.call('bookOps', { op: 'add', name: '试题提取', subject: '', grade })
      .then((r) => {
        const id = r && (r._id || r.id);
        if (id) { this._extractBookId = id; this._extractBookGrade = grade; }
        this._ensureBookPromise = null;
        return id;
      })
      .catch((e) => { this._ensureBookPromise = null; throw e; });
    return this._ensureBookPromise;
  },
  // 入队：立即换缩略图、不阻塞快门，真正的上传入库交给后台队列串行处理。
  _enqueueExtract(tempPath) {
    this.setData({ lastExtract: tempPath });
    this._extractQueue = this._extractQueue || [];
    this._extractQueue.push(tempPath);
    this._drainExtractQueue();
  },
  // 后台队列：逐张上传 + 存入「试题提取」本（整张图当一题，无裁剪/无科目年级）。
  // 串行处理（不并发轰炸网络），全程不弹 loading、不占快门——用户可一直拍。
  async _drainExtractQueue() {
    if (this._extractDraining) return;
    this._extractDraining = true;
    try {
      while (this._extractQueue && this._extractQueue.length) {
        const tempPath = this._extractQueue.shift();
        try {
          const bookId = await this._ensureExtractBook();
          if (!bookId) throw new Error('快速记录本创建失败，请重试');
          const fileID = await C.uploadImage(tempPath, 'wrong');
          const rsp = await C.call('addWrong', {
            bookId, imageFileID: fileID, source: '试题提取', rect: { x: 0, y: 0, w: 0, h: 0 }
          });
          if (!rsp || !rsp.id) throw new Error('保存失败');
          C.call('bookOps', { op: 'syncCount', id: bookId }).catch(() => {});
          const n = (this.data.extractCount || 0) + 1;
          if (!this._unloaded) {
            this.setData({ extractCount: n });
            wx.showToast({ title: `已存 ${n} 张`, icon: 'none', duration: 600 });
          }
        } catch (e) {
          if (!this._unloaded) wx.showToast({ title: friendly(e) || '有一张没存上，请重拍', icon: 'none' });
        }
      }
    } finally {
      this._extractDraining = false;
    }
  },
  // 进入「试题提取」本：在那里编辑科目年级 / AI 讲题（都可选）
  goExtractBook() {
    if (!this._extractBookId) { wx.showToast({ title: '还没拍照', icon: 'none' }); return; }
    wx.navigateTo({ url: R.book(this._extractBookId, { name: '试题提取' }) });
  },
  setPageMode(e) {
    const p = e.currentTarget.dataset.p;
    if (p === this.data.pageMode) return;
    // U1: 跳应模式且有未提交页→弹确认
    if (this.data.multiPages.length > 0) {
      wx.showModal({
        title: '未提交的页将被清空',
        content: '已拍 ' + this.data.multiPages.length + ' 页，切换拍摄模式后会丢失，确定切换？',
        confirmText: '切换',
        cancelText: '取消',
        success: (r) => {
          if (!r.confirm) return;
          this.setData({ pageMode: p, multiPages: [], lastPage: '' });
          this._scheduleHideModeTip();
        }
      });
      return;
    }
    this.setData({ pageMode: p });
    if (p === '整页拍摄') this.setData({ multiPages: [], lastPage: '' });
    this._scheduleHideModeTip();
  },
  async album() {
    const paths = await Auth.chooseImage({ count: 1, sourceType: ['album'] }).catch(() => null);
    if (paths && paths[0]) this.handleImage(paths[0]);
  },
  async shoot() {
    if (!this.data.cameraAuthed || !this._ctx) {
      const paths = await Auth.chooseImage({ count: 1, sourceType: ['camera','album'] }).catch(() => null);
      if (paths && paths[0]) this.handleImage(paths[0]);
      return;
    }
    this._ctx.takePhoto({
      quality: 'normal',
      success: (res) => this.handleImage(res.tempImagePath),
      fail: () => wx.showToast({ title: '拍照没成，再拍一张看看', icon: 'none' })
    });
  },
  async handleImage(tempPath) {
    if (!tempPath) { wx.showToast({ title: '图片路径无效', icon: 'none' }); return; }
    // 试题提取：入队后台静默上传入库，立即返回——不阻塞快门，可连续快速拍。
    if (this.data.mode === 'extract') {
      this._enqueueExtract(tempPath);
      return;
    }
    if (this.data.uploading) return;
    if (this.data.pageMode === '跨页拍摄') {
      // 跨页模式：这里收集，不跳预览
      const pages = [...this.data.multiPages, tempPath];
      this.setData({ multiPages: pages, lastPage: tempPath });
      wx.showToast({ title: `已收集 ${pages.length} 页`, icon: 'none', duration: 800 });
      return;
    }
    this.setData({ uploading: true });
    wx.navigateTo({
      url: '/pages/preview/preview?src=' + encodeURIComponent(tempPath) + '&bookId=' + encodeURIComponent(this.data.bookId || '') + '&flow=' + encodeURIComponent(this.data.mode),
      complete: () => this.setData({ uploading: false })
    });
  },

  // 跨页：完成拍摄后跳预览页(必须至少 2 张)
  finishMulti() {
    if (!this.data.multiPages.length) {
      wx.showToast({ title: '还没拍任何页', icon: 'none' });
      return;
    }
    if (this.data.multiPages.length < 2) {
      wx.showToast({ title: '跨页拍摄至少需要 2 张', icon: 'none' });
      return;
    }
    // 临时存一下，预览页从 globalData 读；同时把临时图复制到 USER_DATA_PATH 并持久化草稿，
    // 进程被回收（globalData 丢失）后 preview 仍可从草稿完整恢复（F: 多页拍摄草稿恢复）。
    const app = getApp();
    let pages = this.data.multiPages;
    try {
      pages = Draft.persistPages(this.data.multiPages);
      Draft.saveDraft({
        pages,
        bookId: this.data.bookId || '',
        flow: this.data.mode,
        currentPageIdx: 0,
        multiPageRects: {},
        at: Date.now()
      });
    } catch (_) {
      // 持久化失败兜底：仍用临时路径，至少当前进程可用
    }
    app.globalData.multiPagesTemp = pages;
    wx.navigateTo({
      url: '/pages/preview/preview?multi=1&bookId=' + encodeURIComponent(this.data.bookId || '') + '&flow=' + encodeURIComponent(this.data.mode)
    });
    this.setData({ multiPages: [], lastPage: '' });
  },

});
