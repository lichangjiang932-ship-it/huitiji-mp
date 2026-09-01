// settings 注销不能把云函数的 {ok:false} 当成功，否则本地清空后云端数据仍在。
const assert = require('assert');
const Module = require('module');

const originalLoad = Module._load;
const oldPage = global.Page;
const oldGetApp = global.getApp;
const oldWx = global.wx;

let pageDef;
let cloudResult = { ok: false, code: 'delete_file_failed' };
let cleared = 0;
let relaunched = 0;
let failureModal = 0;

Module._load = function (request, parent, ...rest) {
  if (/utils\/cloud\.js$/.test(request)) return { call: async () => cloudResult };
  if (/utils\/report-queue\.js$/.test(request)) return { getQueue: () => [] };
  if (/utils\/log\.js$/.test(request)) return { warn() {} };
  // 与真实 feature-flags 保持同形：settings.js 读 reviewRemindEnabled/文案渲染复习提醒项
  if (/utils\/feature-flags\.js$/.test(request)) {
    return {
      debug: false,
      REVIEW_REMIND_TMPL_IDS: [],
      reviewRemindEnabled: () => false,
      REVIEW_REMIND_DISABLED_TEXT: '提醒功能未开放'
    };
  }
  if (/utils\/contact\.js$/.test(request)) return { ICP: '' };
  if (/utils\/routes\.js$/.test(request)) return {};
  return originalLoad.call(this, request, parent, ...rest);
};

global.getApp = () => ({ globalData: { version: 'test' } });
global.Page = (def) => { pageDef = def; };
global.wx = {
  showModal(opts) {
    if (/注销失败/.test(opts.title || '')) { failureModal++; return; }
    if (typeof opts.success === 'function') opts.success({ confirm: true });
  },
  showLoading() {}, hideLoading() {},
  clearStorageSync() { cleared++; },
  reLaunch() { relaunched++; }
};

function flush() { return new Promise(resolve => setImmediate(resolve)); }

(async () => {
  try {
    delete require.cache[require.resolve('../miniprogram/packageMore/settings/settings.js')];
    require('../miniprogram/packageMore/settings/settings.js');
    assert.ok(pageDef && typeof pageDef.tap === 'function');

    pageDef.tap.call(pageDef, { currentTarget: { dataset: { k: 'cancel' } } });
    await flush();
    assert.strictEqual(failureModal, 1, 'business failure should show failure modal');
    assert.strictEqual(cleared, 0, 'business failure must not clear local storage');
    assert.strictEqual(relaunched, 0, 'business failure must not relaunch as logged out');

    cloudResult = { ok: true };
    pageDef.tap.call(pageDef, { currentTarget: { dataset: { k: 'cancel' } } });
    await flush();
    assert.strictEqual(cleared, 1);
    assert.strictEqual(relaunched, 1);
    console.log('settings delete-account result contract ok');
  } finally {
    Module._load = originalLoad;
    global.Page = oldPage;
    global.getApp = oldGetApp;
    global.wx = oldWx;
  }
})().catch(e => { console.error(e); process.exit(1); });
