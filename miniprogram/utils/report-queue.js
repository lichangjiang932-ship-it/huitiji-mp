// utils/report-queue.js
// 错误日志离线队列单一入口。所有读 / 写 / 清都从这里走，避免 storage key 散落、
// 拼错（如 __pending_reports vs __reports_pending）。

const STORAGE_KEY = '__reports_pending';
const MAX_LEN = 30; // 与 report.js 历史保留口径一致

function getQueue() {
  try { return wx.getStorageSync(STORAGE_KEY) || []; }
  catch (e) { return []; }
}

function setQueue(arr) {
  const list = Array.isArray(arr) ? arr.slice(0, MAX_LEN) : [];
  try { wx.setStorageSync(STORAGE_KEY, list); } catch (e) {}
  return list;
}

function pushQueue(item) {
  const q = getQueue();
  q.unshift(item);
  return setQueue(q);
}

function clearQueue() {
  try { wx.removeStorageSync(STORAGE_KEY); } catch (e) {}
}

module.exports = { STORAGE_KEY, MAX_LEN, getQueue, setQueue, pushQueue, clearQueue };
