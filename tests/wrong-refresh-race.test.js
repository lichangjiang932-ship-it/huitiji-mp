// M2: wrong.js 切 tab 竞态守护——并发触发两次 refresh()，第一次响应延迟、第二次立即返回。
// 旧（第一次）响应晚到必须被丢弃，最终 rawList 等于第二次结果，不被旧页覆盖。
const assert = require('assert');
const path = require('path');

function resolve(p) { return path.resolve(__dirname, '..', p); }

global.getApp = () => ({ globalData: { subjects: ['语文', '数学'] } });
const storage = { wrongList: [] };
global.wx = {
  getStorageSync(k) { return storage[k]; },
  setStorageSync(k, v) { storage[k] = v; },
  showToast: () => {},
  showModal: () => {},
  navigateTo: () => {},
};

// 按调用顺序返回不同长度的结果：第 1 次延迟 30ms（旧 tab），第 2 次立即（新 tab）
let call = 0;
const C = require(resolve('miniprogram/utils/cloud.js'));
C.ready = () => Promise.resolve();
C.fmtDate = () => ({ iso: '2026-01-01T00:00:00.000Z', label: '1月1日' });
C.getAll = () => {
  const n = ++call;
  if (n === 1) {
    // 旧请求：3 条，延迟 30ms 后才 resolve
    return new Promise(res => setTimeout(() => res([
      { _id: 'a1', subject: '语文' },
      { _id: 'a2', subject: '语文' },
      { _id: 'a3', subject: '语文' },
    ]), 30));
  }
  // 新请求：1 条，立即返回
  return Promise.resolve([{ _id: 'b1', subject: '数学' }]);
};
C.db = () => ({
  collection: () => ({
    where: () => ({ orderBy: () => ({ field: () => ({}) }) }),
    orderBy: () => ({ field: () => ({}) }),
  }),
});

const Mastery = require(resolve('miniprogram/utils/mastery.js'));
Mastery.tierOf = () => ({ color: '' });

// 关掉 list-cache / page-perf 的跳过逻辑，确保每次 refresh 都真正发请求
const LC = require(resolve('miniprogram/utils/list-cache.js'));
LC.get = () => null;
LC.set = () => {};
const Perf = require(resolve('miniprogram/utils/page-perf.js'));
Perf.shouldSkipRefresh = () => false;

let pageDef;
global.Page = def => { pageDef = def; };
require(resolve('miniprogram/pages/wrong/wrong.js'));
assert.ok(pageDef && typeof pageDef.refresh === 'function', 'wrong 应导出 refresh');

function makePage() {
  return {
    ...pageDef,
    data: JSON.parse(JSON.stringify(pageDef.data || {})),
    setData(patch, cb) {
      Object.assign(this.data, patch);
      if (typeof cb === 'function') cb();
    },
  };
}

(async () => {
  const page = makePage();

  // 先选语文（旧 tab）并让它跑过 C.ready、进入 getAll(语文) 挂起态，
  // 再切数学（新 tab）。这样两个请求都真正发出，旧请求 getAll 晚到才能验证被丢弃。
  page.data.activeSubject = '语文';
  const p1 = page.refresh();
  await new Promise(r => setTimeout(r, 0));
  page.data.activeSubject = '数学';
  const p2 = page.refresh();

  await Promise.all([p1, p2]);
  // 等旧请求的延迟也过去，确认它晚到也不会覆盖
  await new Promise(r => setTimeout(r, 50));

  // rawList 现挂在实例 this._rawList（不再进 data，避免大数组过 IPC）
  assert.strictEqual(page._rawList.length, 1,
    '最终 _rawList 必须是第二次（数学）的 1 条，旧请求 3 条晚到不得覆盖');
  assert.strictEqual(page._rawList[0]._id, 'b1',
    '最终 _rawList 内容应为新请求结果 b1');

  console.log('wrong refresh race ok');
})().catch(e => { console.error(e); process.exit(1); });
