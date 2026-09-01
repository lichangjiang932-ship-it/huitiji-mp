// tests/helpers/wx-mock.js · 统一的 wx API mock harness
//
// 背景：此前每个测试文件各写一套 global.wx（28 个文件重复），
// 且大多只 stub 到"刚好不报错"，模块换个 API 就漏。这里给一份**默认全量**实现，
// 用例只覆盖自己关心的部分。
//
// 用法：
//   const { withWx } = require('../helpers/wx-mock.js');
//   withWx({ /* 覆盖项 */ }, (mod, wx) => { ... }, 'utils/streak.js');
//
// 关键：每次 withWx 都会清 require 缓存重新加载目标模块，
// 保证模块内部的模块级缓存（如 image-cache 的 _mem）是干净的。

const path = require('path');

// 建一份带内存 storage 的默认 wx。__calls 记录调用次数便于断言。
function makeWx(overrides) {
  const storage = {};
  const calls = {
    downloadFile: 0, setStorage: 0, setStorageSync: 0, removeStorageSync: 0,
    getTempFileURL: 0, unlink: 0, showToast: 0, showModal: 0, cloudCall: 0,
    compressImage: 0, copyFile: 0
  };
  const unlinked = [];

  const base = {
    env: { USER_DATA_PATH: '/tmp/userdata' },
    getStorageSync: (k) => (k in storage ? storage[k] : ''),
    setStorageSync: (k, v) => { calls.setStorageSync++; storage[k] = v; },
    removeStorageSync: (k) => { calls.removeStorageSync++; delete storage[k]; },
    setStorage: ({ key, data, success }) => {
      calls.setStorage++; storage[key] = data; success && success({});
    },
    clearStorageSync: () => { Object.keys(storage).forEach(k => delete storage[k]); },
    getStorageInfoSync: () => ({ currentSize: Object.keys(storage).length, keys: Object.keys(storage) }),
    getAccountInfoSync: () => ({ miniProgram: { envVersion: 'develop' } }),
    getSystemInfoSync: () => ({ platform: 'devtools', windowWidth: 375, windowHeight: 667 }),
    showToast: (o) => { calls.showToast++; o && o.success && o.success({}); },
    showModal: (o) => { calls.showModal++; o && o.success && o.success({ confirm: true }); },
    showLoading: () => {}, hideLoading: () => {},
    vibrateShort: () => {},
    nextTick: (fn) => fn && fn(),
    downloadFile: ({ success }) => {
      calls.downloadFile++;
      success && success({ statusCode: 200, tempFilePath: `/tmp/userdata/dl-${calls.downloadFile}` });
    },
    getFileSystemManager: () => ({
      unlink: ({ filePath, success }) => {
        calls.unlink++; unlinked.push(filePath);
        success && success({});
      },
      access: ({ success }) => { success && success({}); },
      copyFile: ({ success }) => {
        calls.copyFile++;
        success && success({});
      }
    }),
    compressImage: ({ success }) => {
      calls.compressImage++;
      success && success({ tempFilePath: `/tmp/userdata/comp-${calls.compressImage}.jpg` });
    },
    cloud: {
      getTempFileURL: ({ fileList }) => {
        calls.getTempFileURL++;
        return Promise.resolve({
          fileList: (fileList || []).map(f => ({ fileID: f, tempFileURL: `https://cdn.test/${f}` }))
        });
      },
      callFunction: () => { calls.cloudCall++; return Promise.resolve({ result: {} }); },
      database: () => ({})
    }
  };
  return Object.assign(base, overrides || {}, { __storage: storage, __calls: calls, __unlinked: unlinked });
}

// 装好 wx，fresh-require 指定模块（相对 miniprogram/ 的路径），跑 fn(mod, wx)。
//
// 注意 global.wx 的恢复时机：被测模块里常有 debounce/setTimeout 的延迟写
// （如 image-cache 的 200ms flush）。若同步跑完就把 global.wx 换掉，
// 这些回调会在"没有 wx"的世界里醒来并报错。因此：
//   - fn 返回 Promise → 等它 settle 后再恢复；
//   - 恢复动作本身再延后一拍（比 debounce 窗口长），让 pending 定时器跑在有效 wx 上。
// 这只影响测试进程的整洁度，不改变被测行为。
const RESTORE_DELAY_MS = 260;

function withWx(overrides, fn, modRelPath) {
  const prev = global.wx;
  const wx = makeWx(overrides);
  global.wx = wx;

  const restore = () => setTimeout(() => { global.wx = prev; }, RESTORE_DELAY_MS);

  let mod = null;
  if (modRelPath) {
    const abs = require.resolve(path.join(__dirname, '..', '..', 'miniprogram', modRelPath));
    delete require.cache[abs];
    mod = require(abs);
  }

  let out;
  try {
    out = fn(mod, wx);
  } catch (e) {
    restore();
    throw e;
  }
  if (out && typeof out.then === 'function') {
    return out.then(
      (v) => { restore(); return v; },
      (e) => { restore(); throw e; }
    );
  }
  restore();
  return out;
}

module.exports = { makeWx, withWx };
