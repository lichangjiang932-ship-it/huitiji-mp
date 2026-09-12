const C = require('../../utils/cloud.js');
const G = require('../../utils/grade-state.js');
const PaperCache = require('../../utils/paper-cache.js');
const R = require('../../utils/routes.js');
const { friendly } = require('../../utils/err-msg.js');
const Img = require('../../utils/image-cache.js');

// P1-9 缩略图预热：列表项小缩略图不直渲云端原图（每次进页重拉 2~4MB），
// 改为 thumbOf 本地缩略图分级——首批 12 条立即生成，滚动到底部再补下一批。
const THUMB_BATCH = 12;
const THUMB_CONCURRENCY = 4;
const THUMB_MAX_SIDE = 600;

Page({
  data: {
    subject: '',
    type: 'paper',  // paper | wrong
    grade: '不限年级',
    gradeLabel: '年级',
    list: [],
    loading: true
  },
  async onLoad(q) {
    this.__active = true; // P1-9 缩略图预热生命周期标记
    if (q) {
      this.setData({
        subject: q.subject || '语文',
        type: q.type || 'paper'
      });
    }
    wx.setNavigationBarTitle({ title: this.data.subject });
  },
  async onShow() {
    // 每次返回都重读全局年级,跟随其他页同步
    const grade = G.getGrade();
    this.setData({ grade, gradeLabel: G.shortLabel(grade) });
    await this.refresh();
  },
  async refresh() {
    this.setData({ loading: true });
    try { await C.ready(); } catch (e) { /* 隐私未同意等：ready() reject 不能变成未处理的 rejection 卡死 loading */ }
    const isPaper = this.data.type === 'paper';
    try {
      const col = isPaper ? 'papers' : 'wrongs';
      // 试卷集合走 wherePapersClause(支持混合卷 gradeBases 数组匹配)
      const gradeWhere = isPaper ? G.wherePapersClause(this.data.grade) : G.whereClause(this.data.grade);
      const _ = C._();
      const where = gradeWhere
        ? _.and([{ subject: this.data.subject }, gradeWhere])
        : { subject: this.data.subject };
      const normDate = arr => arr.map(x => {
        const { iso, label } = C.fmtDate(x.createdAt);
        return { ...x, createdAt: iso, dateStr: label };
      });
      // 小程序端单次 .get() 上限 20，旧写法 limit(50).get() 会让该学科列表最多显示 20 条；走 getAll 分页拉全。
      const rows = await C.getAll(C.db().collection(col).where(where).orderBy('createdAt','desc'), 200);
      if (isPaper) PaperCache.merge(rows || []);
      const list = normDate(rows);
      this.setData({ list, loading: false });
      // P1-9：带图项排队生成本地缩略图（首批立即，滚到底部续批）
      this._queueThumbs(list);
    } catch (e) {
      const local = isPaper
        ? PaperCache.get()
        : (wx.getStorageSync('wrongList') || []).filter(x => x.subject === this.data.subject);
      const normDate = arr => arr.map(x => {
        const { iso, label } = C.fmtDate(x.createdAt);
        return { ...x, createdAt: iso, dateStr: label };
      });
      const list = normDate(G.filterList(local, this.data.grade));
      this.setData({ list, loading: false });
      // 离线兜底列表同样预热缩略图（缓存图多为已下载过的，命中率更高）
      this._queueThumbs(list);
    }
  },
  // P1-9 缩略图预热队列：只处理带图项，先 THUMB_BATCH 条，onReachBottom 续批。
  // _queueSeq 防竞态：refresh 重建列表后，仍在飞行中的旧批次不得把旧题缩略图
  // 写到新列表同下标项（错图），每次重建列表自增序号，异步回调写回前比对。
  _queueThumbs(list) {
    this._queueSeq = (this._queueSeq || 0) + 1;
    const seq = this._queueSeq;
    this._thumbJobs = (list || []).map((x, i) => ({ i, src: x.imageFileID || x.tempPath || '' }))
      .filter(j => j.src);
    this._thumbCursor = 0;
    this._warmThumbs(THUMB_BATCH, seq);
  },
  _warmThumbs(n, seq) {
    if (seq == null) seq = this._queueSeq; // onReachBottom 续批沿用当前序号
    if (!this._thumbJobs || this._thumbCursor >= this._thumbJobs.length) return;
    const batch = this._thumbJobs.slice(this._thumbCursor, this._thumbCursor + n);
    this._thumbCursor += batch.length;
    (async () => {
      // 每批内 THUMB_CONCURRENCY 并发生成，全批完成后一次增量 setData
      for (let i = 0; i < batch.length; i += THUMB_CONCURRENCY) {
        const chunk = batch.slice(i, i + THUMB_CONCURRENCY);
        const paths = await Promise.all(chunk.map(j =>
          Img.thumbOf(j.src, THUMB_MAX_SIDE).catch(() => '')
        ));
        // 页面已卸载或列表已重建（旧批次晚到）：丢弃，不写 setData
        if (!this.__active || seq !== this._queueSeq) return;
        const patch = {};
        let changed = false;
        chunk.forEach((j, k) => {
          const p = paths[k];
          // 双保险：写入前再校验该下标的源图仍是同一张（防队列建立后列表项被替换）
          const item = this.data.list[j.i];
          if (p && item && (item.imageFileID || item.tempPath) === j.src && item.thumbPath !== p) {
            patch['list[' + j.i + '].thumbPath'] = p;
            changed = true;
          }
        });
        if (changed) this.setData(patch);
      }
    })();
  },
  // 滚动到底部：补预热下一批缩略图
  onReachBottom() { this._warmThumbs(THUMB_BATCH); },
  onUnload() { this.__active = false; },
  back() { wx.navigateBack(); },
  pickGrade() { this.setData({ gpVisible: true }); },
  onGradePick(e) {
    const v = e.detail.value;
    G.setGrade(v);
    this.setData({ grade: v, gradeLabel: G.shortLabel(v), gpVisible: false });
    this.refresh();
  },
  onGradeClose() { this.setData({ gpVisible: false }); },
  goShoot() { wx.navigateTo({ url: R.shoot() }); },
  open(e) {
    const id = e.currentTarget.dataset.id;
    // 试卷打开 print 页, 错题打开 detail 页
    if (this.data.type === 'paper') {
      wx.navigateTo({ url: R.printPaper(id) });
    } else {
      wx.navigateTo({ url: R.detail(id) });
    }
  },
  longpressItem(e) {
    const { id, title } = e.currentTarget.dataset || {};
    if (!id) return;
    // 目前只为 paper 类型提供长按删除 (错题删除在 detail 页内已有)
    if (this.data.type !== 'paper') return;
    wx.showActionSheet({
      itemList: ['删除该组卷'],
      success: (r) => {
        if (r.tapIndex !== 0) return;
        wx.showModal({
          title: '删除组卷',
          content: `确定删除「${title || '这份试卷'}」吗？\n会同步清掉云端 PDF 文件，本动作不可恢复。`,
          confirmColor: '#e3504e',
          success: async (mr) => {
            if (!mr.confirm) return;
            try {
              const rsp = await C.call('delPaper', { id });
              if (!rsp || !rsp.ok) throw new Error((rsp && rsp.msg) || '删除失败');
              wx.showToast({ title: '已删除' });
              this.refresh();
            } catch (err) {
              wx.showToast({ title: friendly(err) || '删除失败', icon: 'none' });
            }
          }
        });
      }
    });
  }
});
