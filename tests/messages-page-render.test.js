// audit-67 PR-T: 消息中心页面渲染回归
// 实际页面文件：miniprogram/packageMore/messages/messages.js
//
// 守住两条历史曾出 bug 的行为：
//   1. 云返回空 → list 也应为空数组（而不是 undefined / null，否则 wxml 里
//      list.length===0 的空态分支判断会变 truthy 错乱）
//   2. tab 切换后 list 必须真过滤（曾经只改 activeTab 不重算 list，导致
//      "互动"页还显示系统消息）
const assert = require('assert');
const path = require('path');

let pageDef;
const cloudCalls = { ready: 0, get: 0, calls: [] };

global.getApp = () => ({ globalData: { cloudReady: true, openid: 'test_openid', privacyAgreed: true } });
global.Page = def => { pageDef = def; };

function makeDb(returnRows) {
  return {
    collection: () => ({
      orderBy: () => ({
        limit: () => ({
          get: () => {
            cloudCalls.get++;
            return Promise.resolve({ data: returnRows });
          }
        })
      })
    })
  };
}

const storage = {};
global.wx = {
  getStorageSync(k) { return storage[k]; },
  setStorageSync(k, v) { storage[k] = v; },
  showToast: () => {},
  showModal: () => {},
  navigateBack: () => {},
  cloud: {
    database: () => makeDb([]),  // 默认空，单测内会覆盖
    callFunction: ({ name, data }) => {
      cloudCalls.calls.push({ name, data });
      return Promise.resolve({ result: { ok: true } });
    }
  }
};

// 清缓存避免被其他 test 污染
const cloudPath = path.resolve(__dirname, '../miniprogram/utils/cloud.js');
const errPath = path.resolve(__dirname, '../miniprogram/utils/error.js');
const msgPath = path.resolve(__dirname, '../miniprogram/packageMore/messages/messages.js');
delete require.cache[cloudPath];
delete require.cache[errPath];
delete require.cache[msgPath];

require(msgPath);

assert.ok(pageDef && typeof pageDef.onShow === 'function',
  'messages page should expose onShow');
assert.ok(typeof pageDef._applyTab === 'function',
  'messages page should expose _applyTab (audit-67: tab 切换必须真过滤)');
assert.ok(typeof pageDef.switchTab === 'function',
  'messages page should expose switchTab');

function makePage(extraData) {
  const setDataLog = [];
  const p = {
    ...pageDef,
    data: JSON.parse(JSON.stringify(pageDef.data || {})),
    setData(patch, cb) {
      setDataLog.push(patch);
      Object.assign(this.data, patch);
      if (cb) cb();
    },
    _setDataLog: setDataLog
  };
  Object.assign(p.data, extraData || {});
  return p;
}

(async () => {
  // ── 场景 1: 云返回空 → list = []，UI 走空态分支 ───────────────────
  {
    global.wx.cloud.database = () => makeDb([]);
    const page = makePage();
    await page.onShow();
    assert.ok(Array.isArray(page.data.list),
      '云空返回时 list 必须是数组（避免 wxml list.length 判空炸）');
    assert.strictEqual(page.data.list.length, 0,
      '云返回空数组时 list 应为空');
    assert.ok(Array.isArray(page.data.rawList) && page.data.rawList.length === 0,
      'rawList 也应为空数组');
    // 至少 setData 被调过（onShow 初始化 + _applyTab）
    assert.ok(page._setDataLog.length >= 1,
      'onShow 应至少触发一次 setData');
  }

  // ── 场景 2: 云返回多条 + 切 tab → list 必须真过滤 ────────────────
  {
    global.wx.cloud.database = () => makeDb([
      { _id: 'a', type: '系统', title: '系统消息 A', body: 'sys', createdAt: Date.now(), read: false },
      { _id: 'b', type: '互动', title: '互动消息 B', body: 'soc', createdAt: Date.now(), read: false },
      { _id: 'c', type: '系统', title: '系统消息 C', body: 'sys', createdAt: Date.now(), read: true }
    ]);
    const page = makePage();
    await page.onShow();
    // 默认 tab=0 (全部)
    assert.strictEqual(page.data.list.length, 3,
      '默认"全部" tab 应展示全部 3 条');

    // 切到"系统" tab(1)
    page.switchTab({ currentTarget: { dataset: { i: '1' } } });
    assert.strictEqual(page.data.activeTab, 1, 'switchTab 应更新 activeTab');
    assert.strictEqual(page.data.list.length, 2,
      '切到"系统"应只剩 2 条系统消息');
    assert.ok(page.data.list.every(x => x.type === '系统'),
      '过滤结果必须全是系统');

    // 切到"互动" tab(2)
    page.switchTab({ currentTarget: { dataset: { i: '2' } } });
    assert.strictEqual(page.data.list.length, 1,
      '切到"互动"应只剩 1 条互动消息');
    assert.strictEqual(page.data.list[0].type, '互动');
  }

  console.log('messages-page-render ok');
})().catch(e => { console.error(e); process.exit(1); });
