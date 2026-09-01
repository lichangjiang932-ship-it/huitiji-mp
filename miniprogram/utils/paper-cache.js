const Log = require('../utils/log.js');
// paperList 离线镜像单一入口。
const STORAGE_KEY = 'paperList';
const MAX_LEN = 500;

function keyOf(paper) {
  if (!paper || typeof paper !== 'object') return '';
  return String(paper._id || paper.id || '');
}

function get() {
  try {
    const list = wx.getStorageSync(STORAGE_KEY);
    return Array.isArray(list) ? list : [];
  } catch (e) {
    return [];
  }
}

function write(list) {
  const out = Array.isArray(list) ? list.slice(0, MAX_LEN) : [];
  try { wx.setStorageSync(STORAGE_KEY, out); } catch (e) { Log.warn('[paper-cache] write 失败', e); }
  return out;
}

function replace(list) {
  const seen = new Set();
  const out = [];
  for (const paper of list || []) {
    const key = keyOf(paper);
    if (!key || seen.has(key)) continue;
    seen.add(key);
    out.push(paper);
  }
  return write(out);
}

function merge(list) {
  const current = get();
  const byKey = new Map();
  current.forEach((paper) => {
    const key = keyOf(paper);
    if (key) byKey.set(key, paper);
  });

  const freshKeys = [];
  for (const paper of list || []) {
    const key = keyOf(paper);
    if (!key) continue;
    if (!freshKeys.includes(key)) freshKeys.push(key);
    byKey.set(key, { ...(byKey.get(key) || {}), ...paper });
  }

  const out = freshKeys.map(key => byKey.get(key));
  current.forEach((paper) => {
    const key = keyOf(paper);
    if (key && !freshKeys.includes(key)) out.push(byKey.get(key));
  });
  return write(out);
}

function update(id, patch) {
  const key = String(id || '');
  if (!key || !patch || typeof patch !== 'object') return get();
  return write(get().map((paper) => (
    keyOf(paper) === key ? { ...paper, ...patch } : paper
  )));
}

function remove(id) {
  const key = String(id || '');
  if (!key) return get();
  return write(get().filter(paper => keyOf(paper) !== key));
}

module.exports = { STORAGE_KEY, MAX_LEN, keyOf, get, replace, merge, update, remove };
