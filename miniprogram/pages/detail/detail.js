const C = require('../../utils/cloud.js');
const { friendly } = require('../../utils/err-msg.js');
const Img = require('../../utils/image-cache.js');
const G = require('../../utils/grade-state.js');
const Log = require('../../utils/log.js');
const { SUBJECTS: SUBJECTS_WHITELIST } = require('../../utils/constants.js');
const _kd = require('../../utils/knowledge-data.js');
const ERROR_TYPES = _kd.ERROR_TYPES;
const DIFFICULTY_LEVELS = _kd.DIFFICULTY_LEVELS;
// audit4 P2-6: errorNameOf 统一从 knowledge-data 取，避免重复定义。
const errorNameOf = _kd.errorNameOf;
const _rs = require('../../utils/review-scheduler.js');
const refreshReviewPlan = _rs.refreshReviewPlan;
const Mastery = require('../../utils/mastery.js');
const FM = require('../../utils/format-math.js');
const Streak = require('../../utils/streak.js');

const QUESTION_TYPES = ['单选','多选','判断','填空','计算','应用','解答','阅读','作文','其他'];

Page({
  data: {
    id: '',
    item: null,
    showAnswer: true, // K2: 默认展开答案，复习场景快 1 步
    practiced: 0,
    analyzing: false,
    // 原图 / 擦除切换：'erased' 默认看擦除后，'original' 看原图
    imgMode: 'erased',
    originalLocal: '',
    erasedLocal: '',
    // K1: 上一道 / 下一道
    siblings: [],     // 全部 id
    curIdx: -1,
    hasPrev: false,
    hasNext: false,
    QUESTION_TYPES,
    questionTypeIdx: -1,
    imgLoadErr: false,
    // ★ 智能教练新增
    kpVisible: false,
    errorSheetVisible: false,
    difficultySheetVisible: false,
    ERROR_TYPES,
    DIFFICULTY_LEVELS,
    masteryLabel: null,
    // AI 出同类题自测：状态机 idle / loading / showing-question / showing-answer
    practiceState: 'idle',
    practiceQ: null,           // { question, answer, explain, questionType }
    practiceSelfDone: false,   // 本题已自评，避免重复落库
  },
  async onLoad(q) {
    if (!q || !q.id) return;
    this.setData({ id: q.id, analyzing: false }); // I4: 全新进页必重置 analyzing
    await this._loadItem(q.id);
    // K1: 试图拉同 bookId 的错题用作 siblings
    this._loadSiblings(q.bookId || (this.data.item && this.data.item.bookId) || 'all');
  },
  async _loadItem(id) {
    await C.ready();
    try {
      const r = await C.db().collection('wrongs').doc(id).get();
      const item = r.data;
      const { iso, label } = C.fmtDate(item.createdAt);
      item.createdAt = iso;
      item.dateStr = label;
      const hasErased = !!item.erasedFileID;
      item.localImg = hasErased ? item.erasedFileID : item.imageFileID;
      // ★ 熟练度：统一口径重算（含错因/难度/逾期），档位与进度条宽度保持一致
      const masteryLabel = Mastery.tierOf(item)
      item.mastery = masteryLabel.score
      // 错因 id → 中文名（meta-row 展示用，避免显示英文 code）
      item.errorTypeName = errorNameOf(item.errorType)
      // AI 公式规范：展示前清洗 LaTeX/乱码（云端存原始，仅展示层清洗）
      item.aiAnswer = FM.format(item.aiAnswer)
      item.aiExplain = FM.format(item.aiExplain)
      item.aiSteps = FM.formatList(item.aiSteps)
      item.aiPlan = FM.formatList(item.aiPlan)
      this.setData({
        id,
        item,
        practiced: item.practiced || 0,
        originalLocal: '',
        erasedLocal: '',
        imgMode: hasErased ? 'erased' : 'original',
        questionTypeIdx: Math.max(0, QUESTION_TYPES.indexOf(item.questionType || '')),
        masteryLabel,
        // 切换错题时重置自测练习，避免上一道的题串到这一道
        practiceState: 'idle',
        practiceQ: null,
        practiceSelfDone: false,
      });
      this._hydrateLocalImages(item);
    } catch (e) {
      const local = (wx.getStorageSync('wrongList') || []).find(x => (x._id||x.id) === id);
      // setData 不接受 undefined, 兜底 null
      this.setData({ id, item: local || null });
    }
  },
  async _hydrateLocalImages(item) {
    if (!item) return;
    const itemId = item._id || item.id || this.data.id;
    const hasErased = !!item.erasedFileID;
    const [originalLocal, erasedLocal] = await Promise.all([
      item.imageFileID ? Img.localOf(item.imageFileID) : Promise.resolve(''),
      hasErased ? Img.localOf(item.erasedFileID) : Promise.resolve('')
    ]);
    if (this.data.id !== itemId) return;
    const localImg = erasedLocal || originalLocal || item.imageFileID || item.tempPath || '';
    this.setData({
      originalLocal,
      erasedLocal,
      item: { ...this.data.item, localImg }
    });
  },
  async _loadSiblings(bookId) {
    try {
      await C.ready();
      let q = C.db().collection('wrongs');
      if (bookId && bookId !== 'all') {
        q = q.where({ bookId });
      } else {
        // 全错题视图：按全局年级过滤，避免拉到 200 条跨年级数据导致 prev/next 跳到无关学段
        const where = G.whereClause();
        if (where) q = q.where(where);
      }
      const r = await q.orderBy('createdAt', 'desc').limit(200).field({ _id: true }).get();
      const ids = (r.data || []).map(x => x._id);
      const idx = ids.indexOf(this.data.id);
      this.setData({
        siblings: ids,
        curIdx: idx,
        hasPrev: idx > 0,
        hasNext: idx >= 0 && idx < ids.length - 1
      });
    } catch (e) { /* 脱机不阻断 */ }
  },
  async goPrev() {
    if (!this.data.hasPrev) { wx.showToast({ title: '已是第一道', icon: 'none' }); return; }
    const id = this.data.siblings[this.data.curIdx - 1];
    await this._loadItem(id);
    const idx = this.data.curIdx - 1;
    this.setData({ curIdx: idx, hasPrev: idx > 0, hasNext: true, analyzing: false });
  },
  async goNext() {
    if (!this.data.hasNext) { wx.showToast({ title: '已是最后一道', icon: 'none' }); return; }
    const id = this.data.siblings[this.data.curIdx + 1];
    await this._loadItem(id);
    const idx = this.data.curIdx + 1;
    this.setData({ curIdx: idx, hasPrev: true, hasNext: idx < this.data.siblings.length - 1, analyzing: false });
  },
  // K11: 复制答案到剪贴板
  copyAnswer() {
    const it = this.data.item || {};
    const parts = [];
    if (it.aiAnswer) parts.push('答案：' + it.aiAnswer);
    if (it.aiExplain) parts.push('思路：' + it.aiExplain);
    if (it.aiSteps && it.aiSteps.length) parts.push('步骤：\n' + it.aiSteps.map((s,i) => (i+1)+'. '+s).join('\n'));
    const text = parts.join('\n\n');
    if (!text) { wx.showToast({ title: '还没有答案可复制', icon: 'none' }); return; }
    wx.setClipboardData({ data: text, success: () => wx.showToast({ title: '答案已复制' }) });
  },

  back() { wx.navigateBack(); },
  toggleAns() { this.setData({ showAnswer: !this.data.showAnswer }); },

  onImgErr(e) {
    Log.warn('detail 图片加载失败', e && e.detail);
    this.setData({ imgLoadErr: true });
  },
  onImgLoad() {
    if (this.data.imgLoadErr) this.setData({ imgLoadErr: false });
  },
  onImgErrTap() {
    // 重试：清 src 再赋值触发 reload
    const item = this.data.item;
    if (!item) return;
    this.setData({ imgLoadErr: false, 'item.localImg': '' });
    setTimeout(() => {
      this.setData({
        'item.localImg': item.erasedFileID || item.imageFileID || item.tempPath || ''
      });
    }, 50);
  },

  async onPickQuestionType(e) {
    const i = Number(e.detail.value);
    if (!(i >= 0 && i < QUESTION_TYPES.length)) return;
    const qt = QUESTION_TYPES[i];
    const item = this.data.item || {};
    if (item.questionType === qt && item.questionTypeUserSet) return;
    // 乐观更新 UI（点路径 setData，避免全量 item 走 IPC）
    this.setData({
      'item.questionType': qt,
      'item.questionTypeUserSet': true,
      questionTypeIdx: i
    });
    try {
      const r = await C.call('updateWrong', {
        id: this.data.id,
        patch: { questionType: qt, questionTypeUserSet: true }
      });
      if (!r || r.ok === false) throw new Error((r && r.msg) || '写入失败');
      wx.showToast({ title: '题型已保存', icon: 'success' });
    } catch (err) {
      Log.warn('题型保存失败', err);
      // 回滚
      this.setData({
        'item.questionType': item.questionType || '',
        'item.questionTypeUserSet': item.questionTypeUserSet || false,
        questionTypeIdx: Math.max(0, QUESTION_TYPES.indexOf(item.questionType || ''))
      });
      wx.showToast({ title: '保存失败', icon: 'none' });
    }
  },
  // 原图 / 擦除图 切换
  toggleImgMode() {
    if (!this.data.erasedLocal) {
      wx.showToast({ title: '该错题未做过擦除', icon: 'none' });
      return;
    }
    const next = this.data.imgMode === 'erased' ? 'original' : 'erased';
    const url = next === 'erased' ? this.data.erasedLocal : this.data.originalLocal;
    this.setData({ imgMode: next, 'item.localImg': url });
  },
  // 点击图片 → 全屏预览(可双指放大、保存到相册)
  previewImage() {
    const it = this.data.item || {};
    const url = it.localImg || it.imageFileID || it.tempPath;
    if (!url) return;
    wx.previewImage({ current: url, urls: [url] });
  },
  async aiAnalyze() {
    if (this.data.analyzing) return;
    const item = this.data.item;
    if (!item || !item.imageFileID) {
      wx.showToast({ title: '需要错题图片', icon: 'none' });
      return;
    }
    // P0-4: 儿童用户未勾选第三方 AI 同意时，前端第一道闸门。云函数会再检一次。
    const stored = wx.getStorageSync('privacyAgreed') || {};
    if (stored.ageGroup === 'minor' && !stored.aiConsent) {
      wx.showModal({
        title: '需要监护人授权',
        content: '小于 14 岁用户使用 AI 讲题需监护人在「我的 - 设置」中开启「第三方 AI 授权」，才能继续。',
        showCancel: false
      });
      return;
    }
    this.setData({ analyzing: true });
    wx.showLoading({ title: 'AI 讲题中...' });
    try {
      const u = wx.getStorageSync('user') || {};
      const gradeRaw = G.getGrade();
      const userGrade = u.studentGrade
        || (gradeRaw && gradeRaw !== '不限年级' ? gradeRaw : '')
        || item.grade
        || '';
      const r = await C.call('aiAnalyzeWrong', {
        fileID: item.imageFileID,
        hint: item.title || '',
        userGrade,
        rect: item.rect || null
      });
      wx.hideLoading();
      if (!r || !r.ok) {
        Log.warn('AI 解析失败', r);
        // 优先用 enum errCode/msg 走友好映射
        const friendlyMsg = friendly(r || 'AI 解析失败');
        wx.showModal({
          title: 'AI 解析失败',
          content: friendlyMsg,
          showCancel: false
        });
        this.setData({ analyzing: false });
        return;
      }
      const truncate = (s, max = 50 * 1024) => {
        if (typeof s !== 'string') return s;
        if (s.length <= max) return s;
        return s.slice(0, max) + '\n…（内容过长已截断）';
      };
      const patch = {
        aiAnswer: truncate(r.answer), aiExplain: truncate(r.explain),
        aiSteps: truncate(r.steps), aiPlan: r.plan,
        knowledge: r.knowledge,
        ocrText: r.ocrText
      };
      // AI 判定出的学科仅在白名单内才覆盖，避免被“高等数学”等越界值干扰
      if (r.subject && SUBJECTS_WHITELIST.indexOf(r.subject) >= 0 && r.subject !== item.subject) {
        patch.subject = r.subject;
      }
      // 标题空时才补，不覆盖用户手写的 label
      if (r.title && !item.title) {
        patch.title = r.title;
      }
      try {
        await C.call('updateWrong', {
          id: this.data.id,
          patch: {
            aiAnswer: patch.aiAnswer,
            aiExplain: patch.aiExplain,
            aiSteps: patch.aiSteps,
            aiPlan: patch.aiPlan,
            knowledge: patch.knowledge,
            ocrText: patch.ocrText,
            aiHint: r.explain,
            tags: r.knowledge,
            ...(patch.subject ? { subject: patch.subject } : {}),
            ...(patch.title ? { title: patch.title } : {}),
            // 用户手动设过的 questionType 不被 AI 覆盖
            ...(r.questionType && !(item && item.questionTypeUserSet) ? { questionType: r.questionType } : {})
          }
        });
      } catch (e) {
        // 云写失败 → 同步补本地副本，下次进页从本地 fallback 读到 AI 结果
        try {
          const list = wx.getStorageSync('wrongList') || [];
          const idx = list.findIndex(x => (x._id || x.id) === this.data.id);
          if (idx > -1) {
            list[idx] = {
              ...list[idx],
              ...patch,
              aiHint: r.explain,
              tags: r.knowledge,
              updatedAt: Date.now()
            };
            wx.setStorageSync('wrongList', list);
          }
        } catch (e2) { /* 本地也失败只能认 */ }
        wx.showToast({ title: '网络异常，AI 答案暂存在本机，建议联网后重新解析', icon: 'none', duration: 3000 });
      }
      // 将 patch 展平为点路径，全量 item setData 会把 10+ KB 文本走 IPC
      const patchSet = {};
      Object.keys(patch).forEach(k => { patchSet['item.' + k] = patch[k]; });
      // 展示前清洗公式（云端存原始，展示层规范）
      patchSet['item.aiAnswer'] = FM.format(patch.aiAnswer);
      patchSet['item.aiExplain'] = FM.format(patch.aiExplain);
      patchSet['item.aiSteps'] = FM.formatList(patch.aiSteps);
      patchSet['item.aiPlan'] = FM.formatList(patch.aiPlan);
      this.setData({
        ...patchSet,
        showAnswer: true,
        analyzing: false
      });
      wx.showToast({ title: '解析完成' });
    } catch (e) {
      wx.hideLoading();
      Log.error('AI 调用失败', e);
      wx.showModal({
        title: 'AI 调用失败',
        content: friendly(e),
        showCancel: false
      });
      this.setData({ analyzing: false });
    }
  },
  async _recordPractice(correct) {
    const item = this.data.item || {}
    // ★ 智能教练：用艾宾浩斯调度器计算下次复习
    //   会了 → 推进间隔+练习次数；还要练(correct=false) → 排到明天、不推进次数（修复"越点越晚出现"）
    const review = refreshReviewPlan(item, correct)
    // 用练习后的完整状态算档位（含「练 ≥2 次但最近仍错 → 封顶基本懂」修正）
    const masteryLabel = Mastery.tierOf({
      ...item,
      practiced: review.practiced,
      mastery: review.mastery,
      nextReviewAt: review.nextReviewAt,
      lastCorrect: !!correct,
    })
    const patch = {
      lastPracticeAt: Date.now(),
      lastCorrect: !!correct,
      lastReviewedAt: review.lastReviewedAt,
      nextReviewAt: review.nextReviewAt,
      mastery: review.mastery,
      reviewIntervalIndex: review.reviewIntervalIndex,
      practiced: review.practiced,
    }
    this.setData({
      practiced: review.practiced,
      masteryLabel,
      'item.practiced': review.practiced,
      'item.mastery': review.mastery,
      'item.nextReviewAt': review.nextReviewAt,
      'item.reviewIntervalIndex': review.reviewIntervalIndex,
      'item.lastReviewedAt': review.lastReviewedAt,
      'item.lastPracticeAt': patch.lastPracticeAt,
      'item.lastCorrect': patch.lastCorrect,
    })
    try {
      await C.call('updateWrong', {
        id: this.data.id,
        patch
      });
    } catch (e) {
      const list = wx.getStorageSync('wrongList') || [];
      const idx = list.findIndex(x => (x._id||x.id) === this.data.id);
      if (idx > -1) {
        list[idx].practiced = review.practiced;
        list[idx].mastery = review.mastery;
        list[idx].nextReviewAt = review.nextReviewAt;
        list[idx].lastPracticeAt = patch.lastPracticeAt;
        list[idx].lastReviewedAt = review.lastReviewedAt;
        list[idx].reviewIntervalIndex = review.reviewIntervalIndex;
        list[idx].lastCorrect = patch.lastCorrect;
        wx.setStorageSync('wrongList', list);
      }
    }

    // ★ 学习激励：记录练习
    Streak.recordPractice()
    // ★ 完全掌握徽章：某题「会了」累计达 5 次即解锁（还要练不推进次数，自然不会误解锁）
    if (correct && review.practiced >= 5) Streak.recordMastered()

    const intervalDays = [1, 3, 7, 15, 30][Math.min(review.reviewIntervalIndex, 4)]
    // ★ 反馈：按统一熟练度档位给文案 + 振动（无 emoji，与全站一致）
    if (correct && masteryLabel.index >= 3) {
      wx.vibrateShort && wx.vibrateShort({ type: 'medium' })
      wx.showToast({ title: `${masteryLabel.label} · ${intervalDays}天后复习`, icon: 'none', duration: 2000 })
    } else if (correct) {
      wx.vibrateShort && wx.vibrateShort({ type: 'light' })
      wx.showToast({ title: `进步中 · ${masteryLabel.label} ${review.mastery}%`, icon: 'none' })
    } else {
      // 还要练：已把这道排到明天再现，给出明确反馈（不再"继续加油"含糊带过）
      wx.showToast({ title: `${masteryLabel.label} · 明天再复习这道`, icon: 'none' })
    }
  },
  markCorrect() { this._recordPractice(true); },
  markWrong() { this._recordPractice(false); },
  // 兼容旧入口
  practice() { this._recordPractice(true); },

  // ===== AI 出同类题 · 自测练习 =====
  // 讲解出现后才显示入口；点「出道同类题测我」→ 云函数 op:'practice' 出 1 道新题。
  async genPractice() {
    if (this.data.practiceState === 'loading') return;
    const item = this.data.item;
    if (!item) return;
    // 前端 consent 第一道闸门（云函数会再检一次），复用 aiAnalyze 同款判断
    const stored = wx.getStorageSync('privacyAgreed') || {};
    if (stored.ageGroup === 'minor' && !stored.aiConsent) {
      wx.showModal({
        title: '需要监护人授权',
        content: '小于 14 岁用户使用 AI 出题需监护人在「我的 - 设置」中开启「第三方 AI 授权」，才能继续。',
        showCancel: false
      });
      return;
    }
    this.setData({ practiceState: 'loading' });
    wx.showLoading({ title: 'AI 出题中...' });
    try {
      const u = wx.getStorageSync('user') || {};
      const gradeRaw = G.getGrade();
      const userGrade = u.studentGrade
        || (gradeRaw && gradeRaw !== '不限年级' ? gradeRaw : '')
        || item.grade
        || '';
      const r = await C.call('aiAnalyzeWrong', {
        op: 'practice',
        knowledge: (item.knowledge && item.knowledge.length ? item.knowledge : item.knowledgePoints) || [],
        questionType: item.questionType || '',
        subject: item.subject || '',
        userGrade,
        stem: item.ocrText || item.title || ''
      });
      wx.hideLoading();
      if (!r || !r.ok) {
        Log.warn('AI 出题失败', r);
        wx.showModal({ title: 'AI 出题失败', content: friendly(r || 'AI 出题失败'), showCancel: false });
        this.setData({ practiceState: this.data.practiceQ ? 'showing-answer' : 'idle' });
        return;
      }
      this.setData({
        practiceState: 'showing-question',
        practiceSelfDone: false,
        practiceQ: {
          question: FM.format(r.question),
          answer: FM.format(r.answer),
          explain: FM.format(r.explain),
          questionType: r.questionType || ''
        }
      });
    } catch (e) {
      wx.hideLoading();
      Log.error('AI 出题调用失败', e);
      wx.showModal({ title: 'AI 出题失败', content: friendly(e), showCancel: false });
      this.setData({ practiceState: this.data.practiceQ ? 'showing-answer' : 'idle' });
    }
  },
  // 「再来一道」：复用 genPractice 重新出题（扣下一配额）
  regenPractice() { this.genPractice(); },
  // 「看答案」：展开答案+解析，露出自评二选一
  revealPracticeAnswer() {
    if (!this.data.practiceQ) return;
    this.setData({ practiceState: 'showing-answer' });
  },
  // 自评落库（复用 updateWrong）：
  //   我会了 → practiced+1 + lastCorrect:true（mastery 由 calculateMastery 自动反映）
  //   还不会 → 仅 lastCorrect:false，不加 practiced，避免虚高 mastery
  selfGotIt() { this._selfEvalPractice(true); },
  selfNotYet() { this._selfEvalPractice(false); },
  async _selfEvalPractice(correct) {
    if (this.data.practiceSelfDone) return;
    const item = this.data.item || {};
    this.setData({ practiceSelfDone: true });
    const now = Date.now();
    const nextPracticed = correct ? (this.data.practiced || 0) + 1 : (this.data.practiced || 0);
    const patch = correct
      ? { practiced: nextPracticed, lastCorrect: true, lastPracticeAt: now }
      : { lastCorrect: false, lastPracticeAt: now };
    // 乐观更新档位：用自评后的状态重算（数值由 calculateMastery 自动反映）
    const masteryLabel = Mastery.tierOf({ ...item, practiced: nextPracticed, lastCorrect: correct });
    this.setData({
      practiced: nextPracticed,
      masteryLabel,
      'item.practiced': nextPracticed,
      'item.mastery': masteryLabel.score,
      'item.lastCorrect': correct,
      'item.lastPracticeAt': now,
    });
    try {
      const r = await C.call('updateWrong', { id: this.data.id, patch });
      if (!r || r.ok === false) throw new Error((r && r.msg) || '写入失败');
    } catch (e) {
      Log.warn('自评落库失败', e);
      const list = wx.getStorageSync('wrongList') || [];
      const idx = list.findIndex(x => (x._id || x.id) === this.data.id);
      if (idx > -1) {
        list[idx] = { ...list[idx], ...patch, mastery: masteryLabel.score, updatedAt: now };
        wx.setStorageSync('wrongList', list);
      }
    }
    wx.showToast({ title: correct ? '已记录：会了' : '已记录：继续练', icon: 'none' });
  },
  remove() {
    wx.showModal({
      title: '删除错题',
      content: '确定删除这道错题吗？',
      confirmColor: '#e3504e',
      success: async (r) => {
        if (!r.confirm) return;
        try {
          await C.call('delWrong', { id: this.data.id });
        } catch (e) {
          const list = (wx.getStorageSync('wrongList') || []).filter(x => (x._id||x.id) !== this.data.id);
          wx.setStorageSync('wrongList', list);
        }
        wx.navigateBack();
      }
    });
  },
  // ★ 知识点选择器
  openKpPicker() { this.setData({ kpVisible: true }) },
  closeKpPicker() { this.setData({ kpVisible: false }) },
  async onKpChange(e) {
    const knowledgePoints = e.detail.value || []
    this.setData({ kpVisible: false, 'item.knowledgePoints': knowledgePoints })
    try {
      await C.call('updateWrong', { id: this.data.id, patch: { knowledgePoints } })
    } catch (e) { Log.warn('知识点保存失败', e) }
  },
  // ★ 错因选择
  openErrorSheet() { this.setData({ errorSheetVisible: true }) },
  closeErrorSheet() { this.setData({ errorSheetVisible: false }) },
  async onErrorPick(e) {
    const errorType = e.currentTarget.dataset.id
    this.setData({
      errorSheetVisible: false,
      'item.errorType': errorType,
      'item.errorTypeName': errorNameOf(errorType)
    })
    try {
      await C.call('updateWrong', { id: this.data.id, patch: { errorType } })
    } catch (e) { Log.warn('错因保存失败', e) }
  },
  // ★ 难度选择
  openDiffSheet() { this.setData({ difficultySheetVisible: true }) },
  closeDiffSheet() { this.setData({ difficultySheetVisible: false }) },
  async onDiffPick(e) {
    const difficulty = Number(e.currentTarget.dataset.v)
    this.setData({ difficultySheetVisible: false, 'item.difficulty': difficulty })
    try {
      await C.call('updateWrong', { id: this.data.id, patch: { difficulty } })
    } catch (e) { Log.warn('难度保存失败', e) }
  },

  onShareAppMessage() {
    const it = this.data.item || {};
    const title = it.title ? `错题分享：${it.title}`.slice(0, 30) : '这道题我家娃错了，求指点';
    return { title, path: '/pages/home/home' };
  },
});
