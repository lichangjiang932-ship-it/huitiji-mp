// audit4 P1-5: image-cache TTL 真实路径回归
// audit3 只断言常量/判断表达式存在，但从未真正触发过 "过期 → 删 mapping → 再次 localOf 应重下" 的路径。
// 本测试用假 wx 全局验证：
//   1) 首次 localOf 触发 wx.downloadFile，返回 tempFilePath
//   2) 立刻再调一次，命中缓存，不再下载
//   3) 把缓存条目的 .at 拨到 8 天前，再调一次，应判过期 → 走 wx.downloadFile 重下
const assert = require('assert');
const path = require('path');

function makeWx() {
  const store = {};
  const calls = { download: 0, getTempFileURL: 0, setStorage: 0 };
  global.wx = {
    env: { USER_DATA_PATH: '/tmp' },
    getStorageSync(k) { return store[k]; },
    setStorageSync(k, v) { store[k] = v; },
    removeStorageSync(k) { delete store[k]; },
    setStorage({ key, data }) { calls.setStorage++; store[key] = data; },
    downloadFile({ url: _url, success }) {
      calls.download++;
      // 假装下载成功，返回一个唯一 tempFilePath
      success && success({ tempFilePath: `/tmp/dl-${calls.download}-${Date.now()}` });
    },
    cloud: {
      getTempFileURL({ fileList }) {
        calls.getTempFileURL++;
        return Promise.resolve({ fileList: fileList.map(f => ({ fileID: f, tempFileURL: `https://x/${f}` })) });
      }
    }
  };
  return { store, calls };
}

(async () => {
  // 清掉 require 缓存以保证模块内部 _mem 是干净的
  const modPath = path.resolve(__dirname, '../miniprogram/utils/image-cache.js');
  delete require.cache[modPath];
  const { calls, store } = makeWx();
  const { localOf } = require(modPath);

  const url = 'https://example.com/a.jpg';
  const p1 = await localOf(url);
  assert.ok(p1.startsWith('/tmp/dl-1-'), `first call should download, got ${p1}`);
  assert.strictEqual(calls.download, 1);

  const p2 = await localOf(url);
  assert.strictEqual(p2, p1, '第二次应命中内存缓存，返回同一 tempFilePath');
  assert.strictEqual(calls.download, 1, '命中时不应再次下载');

  // 把内存 + storage 的 .at 拨到 8 天前
  // （store['__img_cache_v1'] 在异步 flush 前可能还没写入；直接覆盖即可）
  const stale = { [url]: { path: p1, at: Date.now() - 8 * 86400000 } };
  store['__img_cache_v1'] = stale;
  // 重新 require 让模块重读 storage
  delete require.cache[modPath];
  const { localOf: localOf2 } = require(modPath);

  const p3 = await localOf2(url);
  assert.ok(p3.startsWith('/tmp/dl-2-'), `expired entry should trigger re-download, got ${p3}`);
  assert.strictEqual(calls.download, 2, '过期后应重新下载');

  console.log('audit4-image-cache-ttl ok');
})().catch(e => { console.error(e); process.exit(1); });
