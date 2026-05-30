// utils/image-cache.js - fileID/远程 URL 本地缓存
// 思路: wx.cloud.getTempFileURL 拿到的 https://...tcb.qcloud.la/... URL
// 第一次访问 wx.downloadFile 存到 wx.env.USER_DATA_PATH, key→local path 存 storage

const CACHE_KEY = '__img_cache_v1';
const MAX_CACHE_ITEMS = 200;

// 内存层缓存：首次读 storage 后不再反复 setStorageSync 阻塞主线程
let _mem = null;
let _dirty = false;
let _flushTimer = null;

function getCache() {
  if (_mem) return _mem;
  _mem = wx.getStorageSync(CACHE_KEY) || {};
  return _mem;
}
function scheduleFlush() {
  _dirty = true;
  if (_flushTimer) return;
  // 200ms 后批量 flush；连续写入只 flush 一次。异步 setStorage，不阻塞主线程
  _flushTimer = setTimeout(() => {
    _flushTimer = null;
    if (!_dirty) return;
    _dirty = false;
    try { wx.setStorage({ key: CACHE_KEY, data: _mem }); } catch (e) {}
  }, 200);
}

// 新增 key 时调用：仅当超 200 条才排序删一半（LRU）。
function setCache(m) {
  const keys = Object.keys(m);
  if (keys.length > MAX_CACHE_ITEMS) {
    const sorted = keys.sort((a, b) => (m[a].at || 0) - (m[b].at || 0));
    const drop = sorted.slice(0, Math.floor(MAX_CACHE_ITEMS / 2));
    drop.forEach(k => { delete m[k]; });
  }
  _mem = m;
  scheduleFlush();
}

// 命中已有 key 时调用：只更新 .at 时间戳并排期 flush，跳过排序/裁剪，
// 避免每次读图都做一次 O(n log n) 排序阻塞主线程。
function touchCache(m) {
  _mem = m;
  scheduleFlush();
}

// 输入: 一个 cloud:// 的 fileID 或 https URL
// 输出: Promise<string> 本地路径
async function localOf(idOrUrl) {
  if (!idOrUrl) return '';
  const cache = getCache();
  if (cache[idOrUrl] && cache[idOrUrl].path) {
    cache[idOrUrl].at = Date.now();
    touchCache(cache);
    return cache[idOrUrl].path;
  }
  let url = idOrUrl;
  // cloud:// → https
  if (idOrUrl.startsWith('cloud://')) {
    try {
      const r = await wx.cloud.getTempFileURL({ fileList: [idOrUrl] });
      url = r.fileList[0].tempFileURL;
    } catch (e) {
      return idOrUrl;
    }
  }
  // 下载
  return new Promise((resolve) => {
    wx.downloadFile({
      url,
      success: (r) => {
        const c = getCache();
        c[idOrUrl] = { path: r.tempFilePath, at: Date.now() };
        setCache(c);
        resolve(r.tempFilePath);
      },
      fail: () => resolve(idOrUrl)
    });
  });
}

function clearCache() {
  _mem = {};
  _dirty = false;
  if (_flushTimer) { clearTimeout(_flushTimer); _flushTimer = null; }
  wx.removeStorageSync(CACHE_KEY);
}

module.exports = { localOf, clearCache };
