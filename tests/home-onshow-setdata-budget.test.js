// H14 + M3: home onShow setData 合并 + 首次 onShow 防抖
// 加载真实 home.js（mock 全局 + 桩 4 个 _loadXxx），统计 onShow 期间 setData 次数。
const assert = require('assert');
const path = require('path');

global.getApp = () => ({ globalData: { subjects: ['数学'], openid: 'test_openid' }, _initSession: () => Promise.resolve() });

const storage = { messages: [] };
global.wx = {
  getStorageSync(k) { return storage[k]; },
  setStorageSync(k, v) { storage[k] = v; },
  showToast: () => {},
  showModal: () => {},
  navigateTo: () => {},
  reLaunch: () => {},
  switchTab: () => {},
  cloud: { getTempFileURL: ({ success }) => success && success({ fileList: [] }) },
};

let pageDef;
global.Page = def => { pageDef = def; };

function resolve(p) { return path.resolve(__dirname, '..', p); }

// 先加载依赖模块，patch 成可控桩（home.js 持有同一单例引用，运行时取到 patch 后版本）
const C = require(resolve('miniprogram/utils/cloud.js'));
C.ready = () => Promise.resolve();
const G = require(resolve('miniprogram/utils/grade-state.js'));
G.getGrade = () => '不限年级';
G.whereClause = () => null;
const VipCache = require(resolve('miniprogram/utils/vip-cache.js'));
VipCache.getVipQuick = () => ({ vip: false }); // 不同步触发回调
const Streak = require(resolve('miniprogram/utils/streak.js'));
Streak.dailyCheckin = () => ({ currentStreak: 1, longestStreak: 1, totalPractice: 1 });

require(resolve('miniprogram/pages/home/home.js'));
assert.ok(pageDef && typeof pageDef.onShow === 'function', 'home 应导出 onShow');
assert.ok(typeof pageDef._prepareOnShowState === 'function',
  'home 应导出 _prepareOnShowState（H14 同步态合并）');

function makePage() {
  const log = [];
  const p = {
    ...pageDef,
    data: JSON.parse(JSON.stringify(pageDef.data || {})),
    _setDataLog: log,
    setData(patch) { log.push(patch); Object.assign(this.data, patch); },
  };
  // 桩掉 4 个异步加载，各返回一段异步态 payload
  p._privacyAgreed = () => true;
  p._syncHintDismissed = () => Promise.resolve();
  p._maybeAskSubscribe = () => {};
  p._loadCloudUnread = () => Promise.resolve({ unreadCount: 3 });
  p._loadBooks = () => Promise.resolve({ books: [], wrongCount: 0, booksLoaded: true, offline: false });
  p._loadPapers = () => Promise.resolve({ papers: [] });
  p._loadReviewStats = () => Promise.resolve({ reviewOverdue: 0, reviewUpcoming: 0, reviewMsg: '暂无待复习错题' });
  return p;
}

(async () => {
  // —— 用例 1：一次 onShow → 同步态 setData ≤1 + 异步态 setData ≤1（总 ≤2）——
  {
    const page = makePage();
    await page.onShow();
    assert.ok(page._setDataLog.length <= 2,
      `onShow 一次 setData 应 ≤2（原至少 4），实际 ${page._setDataLog.length}`);
    // 同步态：首个 setData 应含 streak / user / unreadCount
    const first = page._setDataLog[0] || {};
    assert.ok('streak' in first && 'user' in first && 'unreadCount' in first,
      '首个（同步态）setData 应合并 streak/user/unreadCount');
    // 异步态：汇总后的 setData 应含 books / papers / reviewOverdue
    const merged = page._setDataLog[1] || {};
    assert.ok('books' in merged && 'papers' in merged && 'reviewOverdue' in merged,
      '第二个（异步态）setData 应汇总 4 个 loader 的结果');
  }

  // —— 用例 2：并发 onShow 两次 → 第二次被 _syncing 锁短路 ——
  {
    const page = makePage();
    let secondShortCircuited = true;
    const origReady = C.ready;
    // 让第一次 onShow 在 await C.ready() 处挂起一会，制造并发窗口
    C.ready = () => new Promise(r => setTimeout(r, 30));
    const first = page.onShow();
    // 第一次已同步置 _syncing=true；第二次应立即 return（不再跑 loader）
    page._loadBooks = () => { secondShortCircuited = false; return Promise.resolve({}); };
    await page.onShow(); // 第二次
    assert.ok(secondShortCircuited, '并发第二次 onShow 应被 _syncing 锁短路，不应再跑 loader');
    await first;
    C.ready = origReady;
    assert.strictEqual(page._syncing, false, '完成后 _syncing 应复位');
  }

  console.log('home onShow setData budget ok');
})().catch(e => { console.error(e); process.exit(1); });
