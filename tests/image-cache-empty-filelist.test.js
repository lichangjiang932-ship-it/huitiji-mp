// audit-67 H1: image-cache 解构防御
// 当 wx.cloud.getTempFileURL 返回 { fileList: [] } 或 fileList[0] 缺 tempFileURL 时，
// localOf 不应抛 TypeError；应回落到原 fileID（或不下载也至少不崩）。
// 历史现象：r.fileList[0].tempFileURL 直接取，空数组下整个图层渲染断掉。
const assert = require('assert');
const path = require('path');

function makeWx(getTempFileURLImpl) {
  const store = {};
  const calls = { download: 0, getTempFileURL: 0 };
  global.wx = {
    env: { USER_DATA_PATH: '/tmp' },
    getStorageSync(k) { return store[k]; },
    setStorageSync(k, v) { store[k] = v; },
    removeStorageSync(k) { delete store[k]; },
    setStorage({ key, data }) { store[key] = data; },
    downloadFile({ url: _url, success, fail }) {
      calls.download++;
      // 模拟"伪 URL（cloud://...）下不下载"——直接 fail 回原 idOrUrl
      // 但本测试关注的是不抛异常，是否真下载不重要
      if (fail) fail({ errMsg: 'mock-not-downloadable' });
      else if (success) success({ tempFilePath: '/tmp/x' });
    },
    cloud: {
      getTempFileURL(arg) {
        calls.getTempFileURL++;
        return Promise.resolve(getTempFileURLImpl(arg));
      }
    }
  };
  return { store, calls };
}

const modPath = path.resolve(__dirname, '../miniprogram/utils/image-cache.js');

(async () => {
  // 场景 1: fileList 是空数组
  {
    delete require.cache[modPath];
    makeWx(() => ({ fileList: [] }));
    const { localOf } = require(modPath);
    const id = 'cloud://env-xxx/test/a.jpg';
    let r;
    try {
      r = await localOf(id);
    } catch (e) {
      assert.fail('空 fileList 不应抛: ' + (e && e.message));
    }
    // 回落语义：要么返回原 idOrUrl，要么是 downloadFile fail 后的 idOrUrl，
    // 总之绝不应该是 undefined / 抛错
    assert.strictEqual(r, id,
      '空 fileList 应回落到原 fileID（避免 r.fileList[0] 触发 TypeError 后整页崩）');
  }

  // 场景 2: fileList[0] 缺 tempFileURL 字段
  {
    delete require.cache[modPath];
    makeWx(() => ({ fileList: [{ fileID: 'cloud://env-xxx/x.jpg' /* no tempFileURL */ }] }));
    const { localOf } = require(modPath);
    const id = 'cloud://env-xxx/x.jpg';
    let r;
    try {
      r = await localOf(id);
    } catch (e) {
      assert.fail('缺 tempFileURL 不应抛: ' + (e && e.message));
    }
    assert.strictEqual(r, id, '缺 tempFileURL 应回落到原 fileID');
  }

  // 场景 3: 整个 r 是 undefined（接口异常返回 falsy）— 走 try/catch return idOrUrl 路径
  {
    delete require.cache[modPath];
    makeWx(() => undefined);
    const { localOf } = require(modPath);
    const id = 'cloud://env-xxx/y.jpg';
    let r;
    try {
      r = await localOf(id);
    } catch (e) {
      assert.fail('r 为 undefined 时不应抛: ' + (e && e.message));
    }
    assert.strictEqual(r, id, 'r=undefined 应回落到原 fileID');
  }

  console.log('image-cache-empty-filelist ok');
})().catch(e => { console.error(e); process.exit(1); });
