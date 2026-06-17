// M7: newbook 本地降级 ID 收口——云端创建失败时不再写本地 storage（脏 _id），
// 直接报错让用户重试。
const assert = require('assert');
const path = require('path');

function resolve(p) { return path.resolve(__dirname, '..', p); }

global.getApp = () => ({ globalData: {} });

const storage = {};
let setStorageCalls = 0;
const toasts = [];
global.wx = {
  getStorageSync(k) { return storage[k]; },
  setStorageSync(k, v) { setStorageCalls += 1; storage[k] = v; },
  showToast(o) { toasts.push(o && o.title); },
  showLoading: () => {},
  hideLoading: () => {},
  showModal: () => {},
  switchTab: () => {},
  navigateBack: () => {},
};
// 功能闸门要求先登录（access.js ensureLoggedIn）；建本场景前提即已登录用户
storage.user = { loggedIn: true };

const C = require(resolve('miniprogram/utils/cloud.js'));
C.ready = () => Promise.resolve();

let pageDef;
global.Page = def => { pageDef = def; };
require(resolve('miniprogram/packageMore/newbook/newbook.js'));
assert.ok(pageDef && typeof pageDef.finish === 'function', 'newbook 应导出 finish');

function makePage() {
  return {
    ...pageDef,
    data: {
      ...JSON.parse(JSON.stringify(pageDef.data || {})),
      name: '我的错题本',
      subjectList: [{ name: '数学', selected: true }, { name: '语文', selected: false }],
      covers: [{ id: 'img1', image: 'cloud://x' }],
      pickedCover: 'img1',
      saving: false,
    },
    setData(patch) { Object.assign(this.data, patch); },
  };
}

(async () => {
  // —— guest_blocked：C.call reject ——
  for (const errObj of [{ errCode: 'guest_blocked' }, new Error('network error')]) {
    setStorageCalls = 0;
    toasts.length = 0;
    delete storage.books;
    C.call = () => Promise.reject(errObj);
    const page = makePage();
    await page.finish();
    assert.strictEqual(setStorageCalls, 0,
      `创建失败时不应写本地 storage（${JSON.stringify(errObj)}）`);
    assert.ok(!storage.books, '不应残留本地降级 books');
    assert.ok(toasts.some(t => /网络异常|重试/.test(t || '')),
      '失败应弹出网络异常提示，实际：' + JSON.stringify(toasts));
    assert.strictEqual(page.data.saving, false, '失败后 saving 应复位以便重试');
  }

  console.log('newbook fallback id ok');
})().catch(e => { console.error(e); process.exit(1); });
