const Log = require('../utils/log.js');
// utils/report-queue.js
// 错误日志离线队列单一入口。所有读 / 写 / 清都从这里走，避免 storage key 散落、
// 拼错（如 __pending_reports vs __reports_pending）。

const STORAGE_KEY = '__reports_pending';
const MAX_LEN = 30; // 与 report.js 历史保留口径一致

function normalizeImage(image) {
  if (typeof image === 'string') {
    return /^cloud:\/\//.test(image)
      ? { localPath: '', fileID: image }
      : { localPath: image, fileID: '' };
  }
  if (!image || typeof image !== 'object') return null;
  const localPath = typeof image.localPath === 'string' ? image.localPath : '';
  const fileID = typeof image.fileID === 'string' ? image.fileID : '';
  return (localPath || fileID) ? { localPath, fileID } : null;
}

function normalizeItem(item) {
  if (!item || typeof item !== 'object') return null;
  const source = Array.isArray(item.images)
    ? item.images
    : (Array.isArray(item.localImages) ? item.localImages : []);
  const images = source.map(normalizeImage).filter(Boolean);
  const normalized = { ...item, images };
  delete normalized.localImages;
  if (!normalized.imageCount && images.length) normalized.imageCount = images.length;
  return normalized;
}

function getQueue() {
  try {
    const raw = wx.getStorageSync(STORAGE_KEY);
    return Array.isArray(raw)
      ? raw.map(normalizeItem).filter(Boolean).slice(0, MAX_LEN)
      : [];
  }
  catch (e) { return []; }
}

function setQueue(arr) {
  const list = Array.isArray(arr)
    ? arr.map(normalizeItem).filter(Boolean).slice(0, MAX_LEN)
    : [];
  try { wx.setStorageSync(STORAGE_KEY, list); } catch (e) { Log.warn('[report-queue] setQueue 失败', e); }
  return list;
}

function pushQueue(item) {
  const q = getQueue();
  const normalized = normalizeItem(item);
  if (normalized) q.unshift(normalized);
  return setQueue(q);
}

function clearQueue() {
  try { wx.removeStorageSync(STORAGE_KEY); } catch (e) { Log.warn('[report-queue] clearQueue 失败', e); }
}

module.exports = {
  STORAGE_KEY, MAX_LEN, normalizeImage, normalizeItem,
  getQueue, setQueue, pushQueue, clearQueue
};
