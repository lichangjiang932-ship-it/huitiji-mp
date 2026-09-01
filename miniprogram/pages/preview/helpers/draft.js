const Log = require('../../../utils/log.js');
// 多页预览草稿：持久化图片副本、路由上下文和每页编辑快照。
const STORAGE_KEY = 'multiPagesDraft';
const FILE_PREFIX = 'multi-draft-';
let fileSeq = 0;

function fsManager() {
  return wx.getFileSystemManager();
}

function userDataPath() {
  return (wx.env && wx.env.USER_DATA_PATH) || '';
}

function managedPrefix() {
  const base = userDataPath();
  return base ? `${base}/${FILE_PREFIX}` : '';
}

function isManagedPage(filePath) {
  const prefix = managedPrefix();
  return !!(prefix && typeof filePath === 'string' && filePath.indexOf(prefix) === 0);
}

function readRawDraft() {
  try {
    const draft = wx.getStorageSync(STORAGE_KEY);
    return draft && typeof draft === 'object' ? draft : null;
  } catch (e) {
    return null;
  }
}

function removeManagedPages(pages) {
  const fs = fsManager();
  for (const filePath of pages || []) {
    if (!isManagedPage(filePath)) continue;
    try { fs.unlinkSync(filePath); } catch (e) { Log.warn('[draft] removeManagedPages 失败', e); }
  }
}

function fileExt(filePath) {
  const match = String(filePath || '').match(/(\.[a-zA-Z0-9]{1,5})(?:\?|$)/);
  return match ? match[1] : '.jpg';
}

function persistPages(tempPaths) {
  if (!Array.isArray(tempPaths) || !tempPaths.length) return [];
  const base = userDataPath();
  if (!base) throw new Error('user_data_path_missing');
  const fs = fsManager();
  const copied = [];
  const pages = [];
  try {
    tempPaths.forEach((src, index) => {
      if (!src) throw new Error('draft_page_missing');
      if (isManagedPage(src)) {
        fs.accessSync(src);
        pages.push(src);
        return;
      }
      const dest = `${base}/${FILE_PREFIX}${Date.now()}-${fileSeq++}-${index}${fileExt(src)}`;
      fs.copyFileSync(src, dest);
      copied.push(dest);
      pages.push(dest);
    });
    return pages;
  } catch (e) {
    removeManagedPages(copied);
    throw e;
  }
}

function normalizeDraft(draft) {
  const pages = Array.isArray(draft && draft.pages) ? draft.pages.slice() : [];
  const maxIndex = Math.max(0, pages.length - 1);
  const rawIndex = Number(draft && draft.currentPageIdx);
  const currentPageIdx = Number.isInteger(rawIndex)
    ? Math.max(0, Math.min(rawIndex, maxIndex))
    : 0;
  return {
    pages,
    bookId: typeof (draft && draft.bookId) === 'string' ? draft.bookId : '',
    flow: typeof (draft && draft.flow) === 'string' ? draft.flow : 'wrong',
    currentPageIdx,
    multiPageRects: draft && draft.multiPageRects && typeof draft.multiPageRects === 'object'
      ? draft.multiPageRects
      : {},
    at: (draft && draft.at) || Date.now(),
    updatedAt: Date.now()
  };
}

function saveDraft(draft) {
  const previous = readRawDraft();
  const next = normalizeDraft(draft);
  try { wx.setStorageSync(STORAGE_KEY, next); } catch (e) { throw e; }
  const keep = new Set(next.pages);
  removeManagedPages(((previous && previous.pages) || []).filter(p => !keep.has(p)));
  return next;
}

function loadDraft() {
  const raw = readRawDraft();
  if (!raw) return null;
  const draft = normalizeDraft(raw);
  if (!draft.pages.length) return null;
  const fs = fsManager();
  try {
    draft.pages.forEach(p => fs.accessSync(p));
    return draft;
  } catch (e) {
    clearDraft(draft);
    return null;
  }
}

function clearDraft(draft) {
  const target = draft && typeof draft === 'object' ? draft : readRawDraft();
  try { wx.removeStorageSync(STORAGE_KEY); } catch (e) { Log.warn('[draft] clearDraft 失败', e); }
  removeManagedPages((target && target.pages) || []);
}

module.exports = {
  STORAGE_KEY,
  FILE_PREFIX,
  persistPages,
  loadDraft,
  saveDraft,
  clearDraft
};
