// utils/image-cache.js - fileID/远程 URL 本地缓存
// 思路: wx.cloud.getTempFileURL 拿到的 https://...tcb.qcloud.la/... URL
// 第一次访问 wx.downloadFile 存到 wx.env.USER_DATA_PATH, key→local path 存 storage

const { debounce } = require('./throttle');
const Log = require('../utils/log.js');

const CACHE_KEY = '__img_cache_v1';
const MAX_CACHE_ITEMS = 200;
// 缓存有效期：超过 7 天未再次访问的本地图，命中也视为未命中走重新下载。
// TTL 的第一作用仍是让远端替换（URL 不变但内容变了）的图有机会重拉。
//
// audit-fix: 淘汰（TTL / LRU）时**同步 unlink 磁盘文件**。此前只 delete 内存映射，
// 文件留在 USER_DATA_PATH（10MB~200MB 配额，取决于机型）里没人回收，
// 长期使用会把配额写满，之后所有 downloadFile / 保存草稿都会失败。
// unlink 一律 fail-safe：文件不存在/已被系统回收都不影响缓存逻辑。
const CACHE_TTL_MS = 7 * 86400000;

// 内存层缓存：首次读 storage 后不再反复 setStorageSync 阻塞主线程
let _mem = null;
let _dirty = false;

// 200ms 后批量 flush；连续写入只 flush 一次。异步 setStorage，不阻塞主线程
const _flush = debounce(() => {
  if (!_dirty) return;
  _dirty = false;
  try { wx.setStorage({ key: CACHE_KEY, data: _mem }); } catch (e) { Log.warn('[image-cache] 缓存落盘失败', e); }
}, 200);

function getCache() {
  if (_mem) return _mem;
  _mem = wx.getStorageSync(CACHE_KEY) || {};
  return _mem;
}
function scheduleFlush() {
  _dirty = true;
  _flush();
}

// 删除磁盘文件。fail-safe：任何异常都吞掉（文件可能已被微信回收）。
// 只删我们自己 downloadFile 下来的临时文件，不碰其它路径。
function unlinkQuiet(filePath) {
  if (!filePath) return;
  try {
    wx.getFileSystemManager().unlink({ filePath, fail: () => {} });
  } catch (e) {
    // 静默：unlink 失败不影响缓存正确性，最坏是文件多留一会儿
  }
}

// 淘汰一批 key：先 unlink 磁盘文件再删内存映射。
function evict(m, keys) {
  keys.forEach(k => {
    const ent = m[k];
    if (ent && ent.path) unlinkQuiet(ent.path);
    delete m[k];
  });
}

// 新增 key 时调用：仅当超 200 条才排序删一半（LRU）。
function setCache(m) {
  const keys = Object.keys(m);
  if (keys.length > MAX_CACHE_ITEMS) {
    const sorted = keys.sort((a, b) => (m[a].at || 0) - (m[b].at || 0));
    const drop = sorted.slice(0, Math.floor(MAX_CACHE_ITEMS / 2));
    evict(m, drop);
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

// ===== 缩略图分级（P1-9, 2026-09）=====
// 列表页（subject-list 等）用 120rpx 小图即可识别题面，直渲 cloud:// 原图 = 每次进页
// 都从云端拉整张原图（错题照片常 2~4MB），列表滚动即流量/内存双浪费。
// thumbOf 把「已下载的原图」在本地压一张 maxSide 缩略图并持久化：
//   - 命中：返回本地缩略图，零网络、零解码
//   - 未命中：localOf 拿原图本地路径 → wx.compressImage 压到 maxSide →
//     copyFile 进 USER_DATA_PATH 持久目录（压缩产物 tempFilePath 会话后可能被系统回收）
//   - fail-open：压缩/拷贝/下载任一失败都回落上一级可用源，绝不抛错、绝不阻断列表
// 缓存独立于原图缓存（__img_thumb_v1），避免与 localOf 的 200 条上限互相挤兑。
const THUMB_CACHE_KEY = '__img_thumb_v1';
const MAX_THUMB_ITEMS = 300;

function getThumbCache() {
  const t = wx.getStorageSync(THUMB_CACHE_KEY) || {};
  return t;
}

function setThumbCache(m) {
  const keys = Object.keys(m);
  if (keys.length > MAX_THUMB_ITEMS) {
    const sorted = keys.sort((a, b) => (m[a].at || 0) - (m[b].at || 0));
    const drop = sorted.slice(0, Math.floor(MAX_THUMB_ITEMS / 2));
    evict(m, drop);
  }
  try { wx.setStorage({ key: THUMB_CACHE_KEY, data: m }); } catch (e) { Log.warn('[image-cache] 缩略图缓存落盘失败', e); }
}

// 稳定字符串 hash（djb2 → 36 进制），用于缩略图持久化文件名，避免中文/超长 key 非法路径
function hashKey(s) {
  let h = 5381;
  for (let i = 0; i < s.length; i++) h = ((h << 5) + h + s.charCodeAt(i)) | 0;
  return (h >>> 0).toString(36);
}

// 同一 key 的并发请求只跑一次下载+压缩，其余等待同一 promise
const _thumbInflight = {};

// 输入: cloud:// fileID 或 https URL；可选 maxSide（压缩后最大边，默认 600）
// 输出: Promise<string> 本地缩略图路径；失败回落原图本地路径/原 URL
async function thumbOf(idOrUrl, maxSide = 600) {
  if (!idOrUrl) return '';
  const key = idOrUrl + '#' + maxSide;
  if (_thumbInflight[key]) return _thumbInflight[key];

  const run = (async () => {
    // 1) 命中本地缩略图缓存（未过期）直接返回
    const tc = getThumbCache();
    const hit = tc[key];
    if (hit && hit.path && Date.now() - (hit.at || 0) <= CACHE_TTL_MS) {
      tc[key].at = Date.now();
      try { wx.setStorage({ key: THUMB_CACHE_KEY, data: tc }); } catch (e) { /* 写失败下次再刷 */ }
      return hit.path;
    }
    // 2) 拿原图本地路径（内部自带 TTL/下载缓存）；失败回落原 URL
    const orig = await localOf(idOrUrl);
    if (!orig || orig === idOrUrl) return orig || idOrUrl;
    // 3) 压缩略图
    let compressed = '';
    try {
      const r = await new Promise((resolve, reject) =>
        wx.compressImage({
          src: orig, quality: 70, compressedWidth: maxSide,
          success: resolve, fail: reject
        }));
      compressed = (r && r.tempFilePath) || '';
    } catch (_) {
      // 老基础库不认 compressedWidth → 退化为仅质量压缩
      try {
        const r2 = await new Promise((resolve, reject) =>
          wx.compressImage({ src: orig, quality: 70, success: resolve, fail: reject }));
        compressed = (r2 && r2.tempFilePath) || '';
      } catch (_) { /* 压缩失败回落原图 */ }
    }
    if (!compressed) return orig;
    // 4) 拷贝到持久目录（压缩产物是临时文件，会话后可能被回收）
    let persistPath = compressed;
    try {
      const fs = wx.getFileSystemManager();
      const dest = wx.env.USER_DATA_PATH + '/thumb-' + hashKey(key) + '.jpg';
      // wx copyFile 对已存在的 dest 会直接失败——先清旧文件，保证过期重生成的链路仍能持久化
      unlinkQuiet(dest);
      await new Promise((resolve, reject) =>
        fs.copyFile({ srcPath: compressed, destPath: dest, success: resolve, fail: reject }));
      persistPath = dest;
    } catch (_) { /* 拷贝失败仍可用本次压缩产物 */ }
    // 5) 写缓存（若拷贝成功则补删压缩临时文件，避免 USER_DATA_PATH 外残留）
    const c = getThumbCache();
    c[key] = { path: persistPath, at: Date.now() };
    setThumbCache(c);
    if (persistPath !== compressed) unlinkQuiet(compressed);
    return persistPath;
  })();

  _thumbInflight[key] = run;
  try {
    return await run;
  } finally {
    delete _thumbInflight[key];
  }
}

// 输入: 一个 cloud:// 的 fileID 或 https URL
// 输出: Promise<string> 本地路径
async function localOf(idOrUrl) {
  if (!idOrUrl) return '';
  const cache = getCache();
  const hit = cache[idOrUrl];
  if (hit && hit.path) {
    // 过期（超 TTL 未访问）则视为未命中，删掉旧记录走重新下载
    if (Date.now() - (hit.at || 0) > CACHE_TTL_MS) {
      evict(cache, [idOrUrl]);
      touchCache(cache);
    } else {
      hit.at = Date.now();
      touchCache(cache);
      return hit.path;
    }
  }
  let url = idOrUrl;
  // cloud:// → https
  if (idOrUrl.startsWith('cloud://')) {
    try {
      const r = await wx.cloud.getTempFileURL({ fileList: [idOrUrl] });
      // audit-67 H1: 解构防御——空 fileList / 缺 tempFileURL 时回落到原 fileID，
      // 避免 r.fileList[0] 取 undefined 触发 TypeError（在 r.fileList=[] 时会炸）。
      const first = (r && r.fileList && r.fileList[0]) || {};
      url = first.tempFileURL || idOrUrl;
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
  // 清缓存时也要落盘删文件，否则「清理缓存」按钮只是让磁盘文件失去索引、更难回收。
  const m = _mem || wx.getStorageSync(CACHE_KEY) || {};
  Object.keys(m).forEach(k => { if (m[k] && m[k].path) unlinkQuiet(m[k].path); });
  _mem = {};
  _dirty = false;
  _flush.cancel();
  wx.removeStorageSync(CACHE_KEY);
  // 缩略图缓存同源清理（P1-9）：独立 storage key，但磁盘文件同样要回收
  const tm = wx.getStorageSync(THUMB_CACHE_KEY) || {};
  Object.keys(tm).forEach(k => { if (tm[k] && tm[k].path) unlinkQuiet(tm[k].path); });
  wx.removeStorageSync(THUMB_CACHE_KEY);
}

// 启动时配额巡检：把已过期的条目一次性清掉（含磁盘文件），
// 并在条目数仍超上限时按 LRU 收敛到上限。
// 设计成同步纯内存操作 + 异步 unlink，app.js onLaunch 调用不阻塞启动。
// 返回清理条目数，便于测试与日志。
function sweep(now) {
  const t = now || Date.now();
  const m = getCache();
  const expired = Object.keys(m).filter(k => t - ((m[k] && m[k].at) || 0) > CACHE_TTL_MS);
  evict(m, expired);
  let dropped = expired.length;
  const keys = Object.keys(m);
  if (keys.length > MAX_CACHE_ITEMS) {
    const sorted = keys.sort((a, b) => (m[a].at || 0) - (m[b].at || 0));
    const over = sorted.slice(0, keys.length - MAX_CACHE_ITEMS);
    evict(m, over);
    dropped += over.length;
  }
  if (dropped) { _mem = m; scheduleFlush(); }
  return dropped;
}

module.exports = { localOf, clearCache, sweep, thumbOf };
