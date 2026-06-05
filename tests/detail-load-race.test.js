// M1: detail.js 异步竞态守护——并发 _loadItem(A)、_loadItem(B)，
// A 的请求后 resolve，最终页面数据必须是 B 的，不被 A 覆盖。
const assert = require('assert');
const path = require('path');

function resolve(p) { return path.resolve(__dirname, '..', p); }

global.getApp = () => ({ globalData: {} });
const storage = { wrongList: [] };
global.wx = {
  getStorageSync(k) { return storage[k]; },
  setStorageSync(k, v) { storage[k] = v; },
  showToast: () => {},
  showModal: () => {},
  navigateBack: () => {},
  vibrateShort: () => {},
};

// 可控的 doc(id).get() —— 为每个 id 暂存 resolver，测试里手动决定 resolve 顺序
const pending = {};
const C = require(resolve('miniprogram/utils/cloud.js'));
C.ready = () => Promise.resolve();
C.fmtDate = () => ({ iso: '2026-01-01T00:00:00.000Z', label: '1月1日' });
C.db = () => ({
  collection: () => ({
    doc: (id) => ({
      get: () => new Promise((res) => { pending[id] = () => res({ data: { _id: id, title: id + '_title' } }); }),
    }),
  }),
});

const Mastery = require(resolve('miniprogram/utils/mastery.js'));
Mastery.tierOf = () => ({ score: 50, label: '基本懂', index: 2 });

let pageDef;
global.Page = def => { pageDef = def; };
require(resolve('miniprogram/pages/detail/detail.js'));
assert.ok(pageDef && typeof pageDef._loadItem === 'function', 'detail 应导出 _loadItem');

function makePage() {
  return {
    ...pageDef,
    data: JSON.parse(JSON.stringify(pageDef.data || {})),
    setData(patch) { Object.assign(this.data, patch); },
    _loadSeq: 0,
    // 桩掉副作用，避免干扰
    _hydrateLocalImages: () => {},
    _loadSiblings: () => {},
  };
}

(async () => {
  const page = makePage();
  // 并发触发 A、B（B 后发起，序号更大）
  const pA = page._loadItem('A');
  const pB = page._loadItem('B');
  // 先 resolve B（新请求），再 resolve A（旧请求，晚到）
  await new Promise(r => setTimeout(r, 5));
  pending['B']();
  await pB;
  pending['A']();
  await pA;

  assert.ok(page.data.item, '加载后 item 不应为空');
  assert.strictEqual(page.data.item._id, 'B',
    '最终 item 必须是后发起的 B，旧请求 A 晚到不得覆盖');
  assert.strictEqual(page.data.id, 'B', 'data.id 也应为 B');

  console.log('detail load race ok');
})().catch(e => { console.error(e); process.exit(1); });
